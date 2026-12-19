"""Security utilities: sliding-window rate limiting (HTTP 429), secret log redaction,
system-wide audit logging (Neo4j :SystemAuditLog + in-memory fallback), and RBAC helpers.
"""

from __future__ import annotations

import collections
import logging
import re
import threading
import time
import uuid
from typing import Any

from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse

_SECRET_PATTERNS = [
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9\-._~+/]+=*"),
    re.compile(r"(?i)((?:api[_-]?key|token|secret|password|passwd|authorization)\s*[=:]\s*['\"]?)([^'\"\s,&}]+)"),
    re.compile(r"\b(gsk_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9\-_]{20,}|sk-[A-Za-z0-9]{16,})\b"),
]


def redact_secrets(text: str) -> str:
    if not text:
        return text
    out = _SECRET_PATTERNS[0].sub(r"\1[REDACTED]", text)
    out = _SECRET_PATTERNS[1].sub(r"\1[REDACTED]", out)
    out = _SECRET_PATTERNS[2].sub("[REDACTED_KEY]", out)
    return out


class SecretRedactingFilter(logging.Filter):
    """Logging filter that masks credentials, API keys, passwords, and bearer tokens."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
            redacted = redact_secrets(msg)
            if redacted != msg:
                record.msg = redacted
                record.args = ()
        except Exception:
            pass
        return True


def install_log_redaction() -> None:
    flt = SecretRedactingFilter()
    for name in ("", "uvicorn", "uvicorn.error", "uvicorn.access", "truthlens", "truthlens.security"):
        lgr = logging.getLogger(name)
        if not any(isinstance(f, SecretRedactingFilter) for f in lgr.filters):
            lgr.addFilter(flt)


# ------------------------------------------------------------------ rate limiter
class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by (bucket, client_ip)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], collections.deque[float]] = {}

    def allow(self, bucket: str, client_ip: str, limit: int, window_s: int) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_s
        key = (bucket, client_ip or "unknown")
        with self._lock:
            dq = self._hits.get(key)
            if dq is None:
                dq = collections.deque()
                self._hits[key] = dq
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, int(window_s - (now - dq[0])) + 1)
                return False, retry_after
            dq.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


rate_limiter = SlidingWindowRateLimiter()

# (path_prefix, method_or_none, bucket_name, max_requests, window_seconds)
RATE_LIMIT_RULES: list[tuple[str, str | None, str, int, int]] = [
    ("/api/auth/login", "POST", "auth_login", 15, 60),
    ("/api/auth/register", "POST", "auth_register", 10, 60),
    ("/api/admin/login", "POST", "admin_login", 10, 60),
    ("/api/auth/select-role", "POST", "auth_role", 20, 60),
    ("/api/pipeline/run", "POST", "pipeline", 20, 60),
    ("/api/workflow/run", "POST", "pipeline", 20, 60),
    ("/api/ingest/bulk", "POST", "ingest_bulk", 10, 60),
    ("/api/ingest/media", "POST", "ingest_media", 15, 60),
    ("/api/ingest", "POST", "ingest", 30, 60),
    ("/api/claims/", "POST", "claims_write", 40, 60),
    ("/api/evidence", "POST", "evidence_write", 40, 60),
    ("/api/review-queue/", "POST", "review_write", 60, 60),
    ("/api/admin/", None, "admin_api", 120, 60),
    ("/api/", None, "api_default", 240, 60),
]


def client_ip_from_request(request: Request) -> str:
    fwd = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if fwd:
        return fwd
    return request.client.host if request.client else "unknown"


def match_rate_limit_rule(path: str, method: str) -> tuple[str, int, int] | None:
    if path == "/health" or path == "/api/health":
        return None
    m = method.upper()
    for prefix, rule_method, bucket, limit, window_s in RATE_LIMIT_RULES:
        if path.startswith(prefix) and (rule_method is None or rule_method == m):
            return bucket, limit, window_s
    return None


async def rate_limit_middleware(request: Request, call_next):
    rule = match_rate_limit_rule(request.url.path, request.method)
    if rule is not None:
        bucket, limit, window_s = rule
        allowed, retry_after = rate_limiter.allow(
            bucket, client_ip_from_request(request), limit, window_s
        )
        if not allowed:
            return JSONResponse(
                status_code=429,
                headers={"Retry-After": str(retry_after)},
                content={
                    "detail": f"Rate limit exceeded ({limit} requests per {window_s}s). Please retry shortly.",
                    "bucket": bucket,
                    "retry_after_seconds": retry_after,
                },
            )
    return await call_next(request)


# ------------------------------------------------------------------ system audit log
_AUDIT_LOCK = threading.Lock()
_AUDIT_MEMORY: collections.deque[dict[str, Any]] = collections.deque(maxlen=500)


def record_system_audit(
    *,
    actor: str,
    role: str,
    action: str,
    target: str = "",
    details: str = "",
    ip: str = "",
) -> dict[str, Any]:
    """Append a critical action to Neo4j :SystemAuditLog and an in-memory fallback ring buffer.

    Never raises, so audit-write outages never crash user workflows.
    """
    entry = {
        "id": f"aud_{uuid.uuid4().hex[:12]}",
        "timestamp": int(time.time()),
        "actor": redact_secrets(str(actor or "anonymous"))[:120],
        "role": redact_secrets(str(role or "unknown"))[:80],
        "action": str(action or "unknown")[:80],
        "target": redact_secrets(str(target or ""))[:160],
        "details": redact_secrets(str(details or ""))[:500],
        "ip": str(ip or "")[:64],
    }
    with _AUDIT_LOCK:
        _AUDIT_MEMORY.appendleft(entry)

    try:
        from graph.neo4j_client import driver as neo4j_driver  # local import to avoid cycles

        with neo4j_driver.session() as session:
            session.run(
                """
                CREATE (l:SystemAuditLog {
                    id: $id,
                    timestamp: $timestamp,
                    actor: $actor,
                    role: $role,
                    action: $action,
                    target: $target,
                    details: $details,
                    ip: $ip
                })
                """,
                **entry,
            )
    except Exception:
        # In-memory fallback already captured the event; log without secrets.
        logging.getLogger("truthlens.security").debug(
            "System audit persisted in memory only for action=%s", entry["action"]
        )
    return entry


def list_system_audit_logs(limit: int = 200, action_filter: str = "") -> list[dict[str, Any]]:
    capped = max(1, min(int(limit or 200), 500))
    flt = (action_filter or "").strip().lower()
    rows: list[dict[str, Any]] = []
    try:
        from graph.neo4j_client import driver as neo4j_driver

        with neo4j_driver.session() as session:
            recs = session.run(
                """
                MATCH (l:SystemAuditLog)
                RETURN l
                ORDER BY coalesce(l.timestamp, 0) DESC
                LIMIT $limit
                """,
                limit=capped,
            )
            for rec in recs:
                node = rec["l"]
                props = dict(node) if node else {}
                rows.append(
                    {
                        "id": str(props.get("id", "")),
                        "timestamp": int(props.get("timestamp") or 0),
                        "actor": str(props.get("actor", "")),
                        "role": str(props.get("role", "")),
                        "action": str(props.get("action", "")),
                        "target": str(props.get("target", "")),
                        "details": str(props.get("details", "")),
                        "ip": str(props.get("ip", "")),
                    }
                )
    except Exception:
        rows = []

    if not rows:
        with _AUDIT_LOCK:
            rows = list(_AUDIT_MEMORY)[:capped]
    else:
        seen_ids = {r["id"] for r in rows}
        with _AUDIT_LOCK:
            for item in _AUDIT_MEMORY:
                if item["id"] not in seen_ids:
                    rows.append(item)
        rows.sort(key=lambda r: int(r.get("timestamp") or 0), reverse=True)
        rows = rows[:capped]

    if flt:
        rows = [
            r
            for r in rows
            if flt in r["action"].lower()
            or flt in r["actor"].lower()
            or flt in r["role"].lower()
            or flt in r["target"].lower()
            or flt in r["details"].lower()
        ]
    return rows


# ------------------------------------------------------------------ RBAC helper
def require_feature_access(
    request: Request,
    response: Response,
    features: str | tuple[str, ...],
    *,
    require_edit: bool = False,
    allow_anonymous: bool = False,
) -> dict[str, Any] | None:
    """Validate user/admin JWT and enforce role feature + view/view_edit permission.

    - Returns the active actor dict (`id`, `name`, `role`, `allowed_features`, `feature_permissions`).
    - If `allow_anonymous=True` and no token is present, returns `None` so public flows still work;
      if a token IS present, its role is strictly enforced (returns 403 on wrong/view-only role).
    - Admin session JWTs (`ADMIN_COOKIE_NAME`) always have full access.
    """
    import auth as auth_svc

    required = (features,) if isinstance(features, str) else tuple(features)

    # Admin cookie grants full access across endpoints
    admin_tok = request.cookies.get(auth_svc.ADMIN_COOKIE_NAME)
    if admin_tok:
        admin_claims, _expired = auth_svc.decode_admin_jwt(admin_tok)
        if admin_claims:
            return {
                "id": "admin",
                "name": str(admin_claims.get("name") or "admin"),
                "role": "admin",
                "allowed_features": list(auth_svc._VALID_FEATURE_IDS),
                "feature_permissions": {fid: "view_edit" for fid in auth_svc._VALID_FEATURE_IDS},
            }

    auth_header = (request.headers.get("authorization") or "").strip()
    token = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else request.cookies.get(auth_svc.SESSION_COOKIE_NAME)

    if not token:
        if allow_anonymous:
            return None
        raise HTTPException(status_code=401, detail="Please sign in to perform this action.")

    claims, expired = auth_svc.decode_jwt_token(token)
    if not claims:
        response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
        msg = "Your session has expired. Please sign in again." if expired else "Invalid session. Please sign in."
        raise HTTPException(status_code=401, detail=msg)

    user = auth_svc.get_user_by_id(str(claims["sub"]))
    if not user:
        response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
        raise HTTPException(status_code=401, detail="User account is inactive or no longer exists.")

    allowed = user.get("allowed_features")
    if isinstance(allowed, list):
        matched = [fid for fid in required if fid in allowed]
        role_name = str(user.get("role") or "Unknown")
        req_label = ", ".join(required)
        if not matched:
            detail = (
                f"You are not authorized for this role. "
                f"Your role ({role_name}) does not have access to this action ({req_label})."
            )
            record_system_audit(
                actor=str(user.get("email") or user.get("name") or user.get("id") or "unknown"),
                role=role_name,
                action="access.denied",
                target=request.url.path,
                details=detail,
                ip=client_ip_from_request(request),
            )
            raise HTTPException(status_code=403, detail=detail)
        if require_edit:
            perms = user.get("feature_permissions")
            if isinstance(perms, dict) and all(perms.get(fid) == "view" for fid in matched):
                detail = (
                    f"You are not authorized for this role action. "
                    f"Your role ({role_name}) has view-only permission for {req_label}."
                )
                record_system_audit(
                    actor=str(user.get("email") or user.get("name") or user.get("id") or "unknown"),
                    role=role_name,
                    action="access.denied",
                    target=request.url.path,
                    details=detail,
                    ip=client_ip_from_request(request),
                )
                raise HTTPException(status_code=403, detail=detail)
    return user
