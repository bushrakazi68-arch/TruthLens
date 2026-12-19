"""Neo4j-backed user authentication, Argon2id encryption, HS256 JWTs, and Google OAuth.

Security model:
- Password hashing: Argon2id (`cryptography.hazmat.primitives.kdf.argon2.Argon2id`).
- User record encryption: All sensitive :AppUser attributes except `name` are sealed
  inside `enc_profile` using AES-256-GCM whose key is derived with Argon2id
  (`enc_salt` per user), alongside a keyed HMAC-SHA256 `email_hash` lookup index.
- Session tokens: Standard HS256 JWT (`typ=JWT`) carrying `sub`, `name`, `role`,
  `iat`, and `exp`; expired tokens fail verification and log the user out.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

from graph.neo4j_client import driver as neo4j_driver, reset_driver

SESSION_COOKIE_NAME = "truthlens_session"
ADMIN_COOKIE_NAME = "truthlens_admin_session"
OAUTH_STATE_COOKIE_NAME = "truthlens_oauth_state"


def jwt_ttl_seconds() -> int:
    """Resolve JWT lifetime from AUTH_JWT_TTL_SECONDS (default 1800s / 30 min)."""
    raw = os.getenv("AUTH_JWT_TTL_SECONDS", "1800").strip()
    try:
        val = int(raw)
        return max(30, min(val, 60 * 60 * 24 * 7))
    except ValueError:
        return 1800


_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_DB_LOCK = threading.Lock()
_KEY_CACHE_LOCK = threading.Lock()
_KEY_CACHE: dict[tuple[str, str], bytes] = {}
_EPHEMERAL_SECRET: str | None = None
_CONSTRAINT_INITIALIZED = False


def _driver():
    """Return active Neo4j driver (read via module import so tests can patch)."""
    return neo4j_driver


def _is_defunct_neo4j_error(exc: Exception) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return (
        "defunct" in msg
        or "serviceunavailable" in name
        or "sessionexpired" in name
        or ("connection" in msg and ("reset" in msg or "closed" in msg or "broken" in msg or "incomplete" in msg))
    )


def _with_neo4j_retry(fn):
    """Run a Neo4j session callback, resetting the Aura pool once if a pooled socket went defunct."""
    global neo4j_driver
    for attempt in range(2):
        try:
            with _driver().session() as session:
                return fn(session)
        except Exception as exc:
            if attempt == 0 and _is_defunct_neo4j_error(exc):
                if type(neo4j_driver).__module__.startswith("neo4j"):
                    neo4j_driver = reset_driver()
                time.sleep(0.15)
                continue
            raise


def _master_secret() -> bytes:
    """Resolve master HMAC/KDF secret from env or stable local key file."""
    global _EPHEMERAL_SECRET
    raw = (
        os.getenv("AUTH_JWT_SECRET")
        or os.getenv("AUTH_SESSION_SECRET")
        or os.getenv("SESSION_SECRET")
        or os.getenv("GEMINI_API_KEY")
        or os.getenv("GROQ_API_KEY")
    )
    if raw and raw.strip():
        return hashlib.sha256(f"truthlens-auth:{raw.strip()}".encode("utf-8")).digest()
    if _EPHEMERAL_SECRET is None:
        secret_file = Path(__file__).resolve().parent / ".auth_secret"
        if secret_file.exists():
            _EPHEMERAL_SECRET = secret_file.read_text(encoding="utf-8").strip()
        else:
            _EPHEMERAL_SECRET = secrets.token_urlsafe(32)
            try:
                secret_file.write_text(_EPHEMERAL_SECRET, encoding="utf-8")
            except OSError:
                pass
    return hashlib.sha256(f"truthlens-auth:{_EPHEMERAL_SECRET}".encode("utf-8")).digest()


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padded = data + ("=" * (-len(data) % 4))
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def init_auth_db() -> None:
    """Ensure Neo4j constraints on :AppUser(email_hash, id) exist when DB allows."""
    global _CONSTRAINT_INITIALIZED
    if _CONSTRAINT_INITIALIZED:
        return
    try:
        with _driver().session() as session:
            session.run(
                "CREATE CONSTRAINT app_user_email_hash IF NOT EXISTS FOR (u:AppUser) REQUIRE u.email_hash IS UNIQUE"
            )
            session.run(
                "CREATE CONSTRAINT app_user_id IF NOT EXISTS FOR (u:AppUser) REQUIRE u.id IS UNIQUE"
            )
        _CONSTRAINT_INITIALIZED = True
    except Exception:
        pass


init_auth_db()


# ------------------------------------------------------------------ Argon2id password hashing
_PW_MEMORY_COST = 65536
_PW_ITERATIONS = 2
_PW_LANES = 4
_PW_LENGTH = 32


def _hash_password(password: str, salt: bytes | None = None) -> str:
    """Hash password with Argon2id and return PHC-formatted hash string."""
    salt_bytes = salt if salt is not None else os.urandom(16)
    kdf = Argon2id(
        salt=salt_bytes,
        length=_PW_LENGTH,
        iterations=_PW_ITERATIONS,
        lanes=_PW_LANES,
        memory_cost=_PW_MEMORY_COST,
    )
    digest = kdf.derive(password.encode("utf-8"))
    return (
        f"$argon2id$m={_PW_MEMORY_COST},t={_PW_ITERATIONS},p={_PW_LANES}"
        f"${_b64url_encode(salt_bytes)}${_b64url_encode(digest)}"
    )


def _verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against Argon2id hash (with legacy scrypt fallback before upgrade)."""
    if not stored_hash:
        return False
    if stored_hash.startswith("$argon2id$"):
        try:
            parts = stored_hash.split("$")
            if len(parts) != 5:
                return False
            params_part, salt_b64, expected_b64 = parts[2], parts[3], parts[4]
            param_map = dict(item.split("=", 1) for item in params_part.split(","))
            kdf = Argon2id(
                salt=_b64url_decode(salt_b64),
                length=len(_b64url_decode(expected_b64)),
                iterations=int(param_map["t"]),
                lanes=int(param_map["p"]),
                memory_cost=int(param_map["m"]),
            )
            kdf.verify(password.encode("utf-8"), _b64url_decode(expected_b64))
            return True
        except Exception:
            return False
    if ":" in stored_hash:
        try:
            salt_b64, expected_b64 = stored_hash.split(":", 1)
            salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
            derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
            cand = base64.urlsafe_b64encode(derived).decode("ascii")
            return hmac.compare_digest(cand, expected_b64)
        except Exception:
            return False
    return False


# ------------------------------------------------------------------ Argon2id per-user field encryption
def _email_blind_index(clean_email: str) -> str:
    return hmac.new(_master_secret(), f"email:{clean_email}".encode("utf-8"), hashlib.sha256).hexdigest()


def _derive_user_data_key(user_id: str, enc_salt_b64: str) -> bytes:
    cache_key = (user_id, enc_salt_b64)
    with _KEY_CACHE_LOCK:
        cached = _KEY_CACHE.get(cache_key)
        if cached is not None:
            return cached

    salt = _b64url_decode(enc_salt_b64)
    kdf = Argon2id(
        salt=salt,
        length=32,
        iterations=1,
        lanes=2,
        memory_cost=16384,
    )
    key = kdf.derive(_master_secret() + f"|user:{user_id}".encode("utf-8"))
    with _KEY_CACHE_LOCK:
        if len(_KEY_CACHE) > 2048:
            _KEY_CACHE.clear()
        _KEY_CACHE[cache_key] = key
    return key


def _encrypt_user_payload(user_id: str, enc_salt_b64: str, payload: dict[str, Any]) -> str:
    key = _derive_user_data_key(user_id, enc_salt_b64)
    nonce = os.urandom(12)
    plaintext = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ct = AESGCM(key).encrypt(nonce, plaintext, user_id.encode("utf-8"))
    return f"argon2id-aesgcm:{_b64url_encode(nonce)}:{_b64url_encode(ct)}"


def _decrypt_user_payload(user_id: str, enc_salt_b64: str, blob: str) -> dict[str, Any]:
    if not blob or not blob.startswith("argon2id-aesgcm:"):
        return {}
    try:
        _, nonce_b64, ct_b64 = blob.split(":", 2)
        key = _derive_user_data_key(user_id, enc_salt_b64)
        raw = AESGCM(key).decrypt(_b64url_decode(nonce_b64), _b64url_decode(ct_b64), user_id.encode("utf-8"))
        data = json.loads(raw.decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _node_props(node: Any) -> dict[str, Any]:
    if node is None:
        return {}
    return dict(node) if not isinstance(node, dict) else node


def _public_user(node: Any) -> dict[str, Any]:
    row = _node_props(node)
    user_id = str(row.get("id", ""))
    enc_salt = str(row.get("enc_salt") or "")
    enc_profile = str(row.get("enc_profile") or "")
    secret_fields = _decrypt_user_payload(user_id, enc_salt, enc_profile) if (user_id and enc_salt and enc_profile) else {}

    def field(key: str, default: Any = "") -> Any:
        if key in secret_fields:
            return secret_fields[key]
        return row.get(key, default)

    allowed_features = field("allowed_features", None)
    raw_perms = field("feature_permissions", None)
    feature_permissions: dict[str, str] | None = None
    if isinstance(raw_perms, dict) and isinstance(allowed_features, list):
        feature_permissions = {
            str(fid): ("view" if str(raw_perms.get(fid, "view_edit")) == "view" else "view_edit")
            for fid in allowed_features
            if str(fid) in _VALID_FEATURE_IDS
        }
    elif isinstance(allowed_features, list):
        feature_permissions = {
            str(fid): "view_edit" for fid in allowed_features if str(fid) in _VALID_FEATURE_IDS
        }

    return {
        "id": user_id,
        "name": str(row.get("name", "")),
        "email": str(field("email", "")),
        "provider": str(field("provider", "local")),
        "avatar_url": str(field("avatar_url", "") or ""),
        "role": str(field("role", "General Citizen") or "General Citizen"),
        "assigned_role_id": str(field("assigned_role_id", "role_general_citizen") or ""),
        "allowed_features": allowed_features,
        "feature_permissions": feature_permissions,
        "account_status": str(field("account_status", "active") or "active"),
        "is_journalist": bool(field("is_journalist", False)),
        "professional_verified": bool(field("professional_verified", False)),
        "role_selection_done": bool(field("role_selection_done", False)),
        "assigned_badge": str(field("assigned_badge", "") or ""),
        "profession": str(field("profession", "") or ""),
        "journalist_status": str(field("journalist_status", "") or ""),
        "journalist_id_number": str(field("journalist_id_number", "") or ""),
        "id_card_photo": str(field("id_card_photo", "") or ""),
        "phone_number": str(field("phone_number", "") or ""),
        "phone_verified": bool(field("phone_verified", False)),
        "organization": str(field("organization", "") or ""),
        "location": str(field("location", "") or ""),
        "preferred_language": str(field("preferred_language", "en") or "en"),
        "website": str(field("website", "") or ""),
        "bio": str(field("bio", "") or ""),
        "created_at": int(row.get("created_at") or field("created_at", 0) or 0),
        "last_login_at": int(field("last_login_at", row.get("last_login_at") or 0) or 0),
        "updated_at": int(field("updated_at", row.get("updated_at") or row.get("created_at") or 0) or 0),
    }


def _extract_encrypted_dict(node: Any) -> dict[str, Any]:
    row = _node_props(node)
    user_id = str(row.get("id", ""))
    enc_salt = str(row.get("enc_salt") or "")
    enc_profile = str(row.get("enc_profile") or "")
    if user_id and enc_salt and enc_profile:
        return _decrypt_user_payload(user_id, enc_salt, enc_profile)
    return {}


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def _clean_text(value: str | None, max_len: int = 120) -> str:
    return " ".join(str(value or "").split())[:max_len]


def _clean_website(value: str | None) -> str:
    raw = str(value or "").strip()[:200]
    if not raw:
        return ""
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return raw
    if not parsed.scheme and "." in raw and " " not in raw:
        return f"https://{raw}"
    raise ValueError("Website link must start with http:// or https://")


def normalize_phone(phone: str | None) -> str:
    digits = re.sub(r"[^\d+]", "", str(phone or "").strip())
    if digits.startswith("00"):
        digits = "+" + digits[2:]
    digit_count = len(re.sub(r"\D", "", digits))
    if digit_count < 8 or digit_count > 15:
        raise ValueError("Enter a valid phone number (8 to 15 digits).")
    return digits


def _clean_id_card_photo(data_url: str | None) -> str:
    val = str(data_url or "").strip()
    if not val:
        return ""
    if not val.startswith("data:image/"):
        raise ValueError("Please upload a valid image file for your journalist ID card.")
    if len(val) > 450_000:
        raise ValueError("ID card image is too large. Please upload a smaller photo (under 300 KB).")
    return val


def create_phone_otp(phone: str) -> dict[str, Any]:
    """Generate a time-limited 6-digit demo OTP signed with the server HMAC key."""
    clean_phone = normalize_phone(phone)
    code = f"{secrets.randbelow(900000) + 100000}"
    exp = int(time.time()) + 600
    payload = {"kind": "otp_challenge", "phone": clean_phone, "code": code, "exp": exp}
    raw = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64url_encode(hmac.new(_master_secret(), raw.encode("ascii"), hashlib.sha256).digest())
    return {
        "phone_number": clean_phone,
        "challenge_token": f"{raw}.{sig}",
        "demo_otp": code,
        "expires_in_seconds": 600,
    }


def verify_phone_otp(phone: str, code: str, challenge_token: str) -> str:
    """Validate 6-digit OTP against signed challenge token and return signed proof token."""
    clean_phone = normalize_phone(phone)
    clean_code = re.sub(r"\D", "", str(code or ""))
    if len(clean_code) != 6:
        raise ValueError("Enter the 6-digit OTP code.")
    if not challenge_token or "." not in challenge_token:
        raise ValueError("Request an OTP first before verifying.")
    try:
        raw, sig = challenge_token.split(".", 1)
        expected_sig = _b64url_encode(
            hmac.new(_master_secret(), raw.encode("ascii"), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(sig, expected_sig):
            raise ValueError("Invalid OTP challenge. Please request a new OTP.")
        payload = json.loads(_b64url_decode(raw).decode("utf-8"))
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Invalid OTP challenge. Please request a new OTP.") from exc

    if payload.get("kind") != "otp_challenge" or int(payload.get("exp", 0)) < int(time.time()):
        raise ValueError("OTP expired. Please request a new OTP.")
    if payload.get("phone") != clean_phone:
        raise ValueError("Phone number changed after requesting OTP. Request a new OTP.")
    if not hmac.compare_digest(str(payload.get("code", "")), clean_code):
        raise ValueError("Incorrect OTP code. Please try again.")

    proof_payload = {"kind": "otp_verified", "phone": clean_phone, "exp": int(time.time()) + 1800}
    proof_raw = _b64url_encode(json.dumps(proof_payload, separators=(",", ":")).encode("utf-8"))
    proof_sig = _b64url_encode(
        hmac.new(_master_secret(), proof_raw.encode("ascii"), hashlib.sha256).digest()
    )
    return f"{proof_raw}.{proof_sig}"


def verify_phone_proof_token(phone: str, proof_token: str | None) -> str:
    clean_phone = normalize_phone(phone)
    if not proof_token or "." not in proof_token:
        raise ValueError("Phone OTP verification is required for journalist accounts.")
    try:
        raw, sig = proof_token.split(".", 1)
        expected_sig = _b64url_encode(
            hmac.new(_master_secret(), raw.encode("ascii"), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(sig, expected_sig):
            raise ValueError("Phone verification could not be confirmed. Verify OTP again.")
        payload = json.loads(_b64url_decode(raw).decode("utf-8"))
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Phone verification could not be confirmed. Verify OTP again.") from exc
    if payload.get("kind") != "otp_verified" or int(payload.get("exp", 0)) < int(time.time()):
        raise ValueError("Phone verification expired. Please verify OTP again.")
    if payload.get("phone") != clean_phone:
        raise ValueError("Phone number does not match the verified OTP number.")
    return clean_phone


def validate_registration(name: str, email: str, password: str) -> tuple[str, str, str]:
    clean_name = _clean_text(name, 80)
    clean_email = normalize_email(email)
    if len(clean_name) < 2:
        raise ValueError("Please enter your full name (at least 2 characters).")
    if not _EMAIL_RE.match(clean_email):
        raise ValueError("Please enter a valid email address.")
    if not password or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if len(password) > 128:
        raise ValueError("Password must be 128 characters or fewer.")
    return clean_name, clean_email, password


def _validate_journalist_credentials(
    id_card_photo: str = "",
    phone_number: str = "",
    location: str = "",
    profession: str = "",
    organization: str = "",
) -> tuple[str, str, str, str, str]:
    clean_org = _clean_text(organization, 100)
    clean_loc = _clean_text(location, 100)
    clean_prof = _clean_text(profession, 80)
    clean_photo = _clean_id_card_photo(id_card_photo)
    if not clean_photo:
        raise ValueError("ID card photo is required to continue as a journalist.")
    clean_phone = normalize_phone(phone_number) if (phone_number or "").strip() else ""
    if len(clean_loc) < 2:
        raise ValueError("Location is required to continue as a journalist.")
    if len(clean_prof) < 2:
        raise ValueError("Profession is required to continue as a journalist.")
    if len(clean_org) < 2:
        raise ValueError("Workplace or organization is required to continue as a journalist.")
    return clean_photo, clean_phone, clean_loc, clean_prof, clean_org


def register_local_user(
    name: str,
    email: str,
    password: str,
    is_journalist: bool = False,
    id_card_photo: str = "",
    phone_number: str = "",
    location: str = "",
    profession: str = "",
    organization: str = "",
    preferred_language: str = "en",
    role_id: str = "",
) -> dict[str, Any]:
    clean_name, clean_email, clean_password = validate_registration(name, email, password)
    clean_lang = _clean_text(preferred_language or "en", 16) or "en"
    requested_role_id = (role_id or "").strip()

    now = int(time.time())
    pw_hash = _hash_password(clean_password)
    user_id = f"usr_{uuid.uuid4().hex[:16]}"
    email_hash = _email_blind_index(clean_email)
    enc_salt = _b64url_encode(os.urandom(16))

    with _DB_LOCK:
        with _driver().session() as session:
            existing = session.run(
                "MATCH (u:AppUser {email_hash: $email_hash}) RETURN u LIMIT 1",
                email_hash=email_hash,
            ).single()
            if existing:
                info = _extract_encrypted_dict(existing["u"])
                if info.get("provider") == "google":
                    raise ValueError("This email uses Google Sign-In. Please continue with Google.")
                raise ValueError("An account with this email already exists. Try signing in instead.")

            assigned_role, needs_verification = _resolve_role_in_session(
                session,
                now,
                role_id=requested_role_id,
                as_journalist=bool(is_journalist),
            )
            if needs_verification:
                clean_photo, clean_phone, clean_loc, clean_prof, clean_org = _validate_journalist_credentials(
                    id_card_photo=id_card_photo,
                    phone_number=phone_number,
                    location=location,
                    profession=profession,
                    organization=organization,
                )
                journalist_status = "unverified"
                professional_verified = False
            else:
                clean_org = _clean_text(organization, 100)
                clean_loc = _clean_text(location, 100)
                clean_prof = _clean_text(profession, 80)
                clean_photo = ""
                clean_phone = ""
                journalist_status = "none"
                professional_verified = False

            secret_payload = {
                "email": clean_email,
                "provider": "local",
                "google_sub": "",
                "avatar_url": "",
                "role": assigned_role["name"],
                "assigned_role_id": assigned_role["id"],
                "allowed_features": list(assigned_role["features"]),
                "feature_permissions": dict(assigned_role.get("feature_permissions") or _default_permissions_map(assigned_role["features"])),
                "account_status": "active",
                "is_journalist": bool(needs_verification),
                "professional_verified": professional_verified,
                "role_selection_done": True,
                "assigned_badge": "",
                "profession": clean_prof,
                "journalist_status": journalist_status,
                "journalist_id_number": "",
                "id_card_photo": clean_photo,
                "phone_number": clean_phone,
                "phone_verified": False,
                "organization": clean_org,
                "location": clean_loc,
                "preferred_language": clean_lang,
                "website": "",
                "bio": "",
                "last_login_at": now,
                "updated_at": now,
            }
            enc_profile = _encrypt_user_payload(user_id, enc_salt, secret_payload)

            rec = session.run(
                """
                CREATE (u:AppUser {
                    id: $id,
                    name: $name,
                    email_hash: $email_hash,
                    password_hash: $password_hash,
                    enc_salt: $enc_salt,
                    enc_profile: $enc_profile,
                    created_at: $now
                })
                RETURN u
                """,
                id=user_id,
                name=clean_name,
                email_hash=email_hash,
                password_hash=pw_hash,
                enc_salt=enc_salt,
                enc_profile=enc_profile,
                now=now,
            ).single()
            if assigned_role.get("id"):
                session.run(
                    """
                    MATCH (u:AppUser {id: $uid}), (r:AppRole {id: $rid})
                    MERGE (u)-[:HAS_ROLE]->(r)
                    """,
                    uid=user_id,
                    rid=assigned_role["id"],
                )
    return _public_user(rec["u"])


def authenticate_local_user(email: str, password: str) -> dict[str, Any]:
    clean_email = normalize_email(email)
    if not _EMAIL_RE.match(clean_email) or not password:
        raise ValueError("Enter your email and password to continue.")
    email_hash = _email_blind_index(clean_email)
    now = int(time.time())

    with _DB_LOCK:
        with _driver().session() as session:
            rec = session.run(
                "MATCH (u:AppUser {email_hash: $email_hash}) RETURN u LIMIT 1",
                email_hash=email_hash,
            ).single()
            if not rec:
                raise ValueError("Invalid email or password.")
            props = _node_props(rec["u"])
            pw_hash = props.get("password_hash")
            if not pw_hash:
                raise ValueError("This account uses Google Sign-In. Please click Continue with Google.")
            if not _verify_password(password, str(pw_hash)):
                raise ValueError("Invalid email or password.")

            user_id = str(props["id"])
            enc_salt = str(props.get("enc_salt") or _b64url_encode(os.urandom(16)))
            secret_fields = _extract_encrypted_dict(props)
            if secret_fields.get("account_status") == "suspended":
                raise ValueError("This account has been suspended by an administrator.")
            secret_fields["last_login_at"] = now
            new_enc = _encrypt_user_payload(user_id, enc_salt, secret_fields)
            upgraded_pw = str(pw_hash) if str(pw_hash).startswith("$argon2id$") else _hash_password(password)
            updated = session.run(
                """
                MATCH (u:AppUser {id: $id})
                SET u.enc_profile = $enc_profile,
                    u.enc_salt = $enc_salt,
                    u.password_hash = $password_hash
                RETURN u
                """,
                id=user_id,
                enc_profile=new_enc,
                enc_salt=enc_salt,
                password_hash=upgraded_pw,
            ).single()
    return _public_user((updated or rec)["u"])


def upsert_google_user(email: str, name: str, google_sub: str, avatar_url: str = "") -> dict[str, Any]:
    clean_email = normalize_email(email)
    clean_name = _clean_text(name or clean_email.split("@")[0], 80) or "TruthLens User"
    email_hash = _email_blind_index(clean_email)
    now = int(time.time())

    def _op(session):
        existing = session.run(
            "MATCH (u:AppUser {email_hash: $email_hash}) RETURN u LIMIT 1",
            email_hash=email_hash,
        ).single()
        if existing:
            props = _node_props(existing["u"])
            user_id = str(props["id"])
            enc_salt = str(props.get("enc_salt") or "")
            secret_fields = _extract_encrypted_dict(props)
            secret_fields["google_sub"] = google_sub
            if avatar_url:
                secret_fields["avatar_url"] = avatar_url
            secret_fields["last_login_at"] = now
            new_enc = _encrypt_user_payload(user_id, enc_salt, secret_fields)
            rec = session.run(
                """
                MATCH (u:AppUser {id: $id})
                SET u.name = CASE WHEN coalesce(u.name, '') = '' THEN $name ELSE u.name END,
                    u.enc_profile = $enc_profile
                RETURN u
                """,
                id=user_id,
                name=clean_name,
                enc_profile=new_enc,
            ).single()
            return _public_user((rec or existing)["u"])

        _ensure_default_roles_in_session(session, now)
        citizen_rec = session.run(
            "MATCH (r:AppRole) WHERE r.id = 'role_general_citizen' OR toLower(r.name) = 'general citizen' RETURN r LIMIT 1"
        ).single()
        citizen_role = _parse_role_node(citizen_rec["r"]) if citizen_rec else dict(_DEFAULT_ROLE_SPECS[0])

        user_id = f"usr_{uuid.uuid4().hex[:16]}"
        enc_salt = _b64url_encode(os.urandom(16))
        secret_payload = {
            "email": clean_email,
            "provider": "google",
            "google_sub": google_sub,
            "avatar_url": avatar_url or "",
            "role": citizen_role["name"],
            "assigned_role_id": citizen_role["id"],
            "allowed_features": list(citizen_role["features"]),
            "feature_permissions": dict(citizen_role.get("feature_permissions") or _default_permissions_map(citizen_role["features"])),
            "account_status": "active",
            "is_journalist": False,
            "professional_verified": False,
            "role_selection_done": False,
            "assigned_badge": "",
            "profession": "",
            "journalist_status": "",
            "journalist_id_number": "",
            "id_card_photo": "",
            "phone_number": "",
            "phone_verified": False,
            "organization": "",
            "location": "",
            "preferred_language": "en",
            "website": "",
            "bio": "",
            "last_login_at": now,
            "updated_at": now,
        }
        enc_profile = _encrypt_user_payload(user_id, enc_salt, secret_payload)
        rec = session.run(
            """
            CREATE (u:AppUser {
                id: $id,
                name: $name,
                email_hash: $email_hash,
                password_hash: null,
                enc_salt: $enc_salt,
                enc_profile: $enc_profile,
                created_at: $now
            })
            RETURN u
            """,
            id=user_id,
            name=clean_name,
            email_hash=email_hash,
            enc_salt=enc_salt,
            enc_profile=enc_profile,
            now=now,
        ).single()
        if citizen_role.get("id"):
            session.run(
                """
                MATCH (u:AppUser {id: $uid}), (r:AppRole {id: $rid})
                MERGE (u)-[:HAS_ROLE]->(r)
                """,
                uid=user_id,
                rid=citizen_role["id"],
            )
        return _public_user(rec["u"])

    with _DB_LOCK:
        return _with_neo4j_retry(_op)


def get_user_by_id(user_id: str) -> dict[str, Any] | None:
    if not user_id:
        return None
    with _DB_LOCK:
        def _load(session):
            rec = session.run(
                "MATCH (u:AppUser {id: $id}) RETURN u LIMIT 1",
                id=user_id,
            ).single()
            if not rec:
                return None, None
            base_user = _public_user(rec["u"])
            rid = str(base_user.get("assigned_role_id") or "").strip()
            rname = str(base_user.get("role") or "").strip().lower()
            role_rec = None
            if rid or rname:
                role_rec = session.run(
                    "MATCH (r:AppRole) WHERE r.id = $rid OR toLower(r.name) = $rname RETURN r LIMIT 1",
                    rid=rid,
                    rname=rname,
                ).single()
            return base_user, role_rec

        user, role_rec = _with_neo4j_retry(_load)
    if not user:
        return None
    if user.get("account_status") == "suspended":
        return None
    if role_rec:
        live_role = _parse_role_node(role_rec["r"])
        user["role"] = live_role["name"]
        user["assigned_role_id"] = live_role["id"]
        user["allowed_features"] = list(live_role["features"])
        user["feature_permissions"] = dict(live_role["feature_permissions"])
    return user


def select_user_role(
    user_id: str,
    account_type: str = "",
    id_card_photo: str = "",
    phone_number: str = "",
    location: str = "",
    profession: str = "",
    organization: str = "",
    role_id: str = "",
) -> dict[str, Any]:
    """Post-signin role selection: supports Civilian, Journalist, and any Admin-created role."""
    if not user_id:
        raise ValueError("Sign in required before selecting a role.")
    choice = (account_type or "").strip().lower()
    requested_role_id = (role_id or "").strip()
    if not requested_role_id and choice not in {"citizen", "civilian", "journalist"}:
        raise ValueError("Please choose a valid role to continue.")
    now = int(time.time())

    def _op(session):
        rec = session.run("MATCH (u:AppUser {id: $id}) RETURN u LIMIT 1", id=user_id).single()
        if not rec:
            raise ValueError("Account not found.")
        props = _node_props(rec["u"])
        enc_salt = str(props.get("enc_salt") or _b64url_encode(os.urandom(16)))
        secret_fields = _extract_encrypted_dict(props)
        if secret_fields.get("account_status") == "suspended":
            raise ValueError("This account has been suspended by an administrator.")

        assigned_role, as_journalist = _resolve_role_in_session(
            session,
            now,
            role_id=requested_role_id,
            as_journalist=(choice == "journalist"),
        )
        if as_journalist:
            clean_photo, clean_phone, clean_loc, clean_prof, clean_org = _validate_journalist_credentials(
                id_card_photo=id_card_photo,
                phone_number=phone_number,
                location=location,
                profession=profession,
                organization=organization,
            )
        else:
            clean_photo = ""
            clean_phone = ""
            clean_loc = ""
            clean_prof = ""
            clean_org = ""

        secret_fields["role"] = assigned_role["name"]
        secret_fields["assigned_role_id"] = assigned_role["id"]
        secret_fields["allowed_features"] = list(assigned_role["features"])
        secret_fields["feature_permissions"] = dict(
            assigned_role.get("feature_permissions") or _default_permissions_map(assigned_role["features"])
        )
        secret_fields["role_selection_done"] = True
        secret_fields["updated_at"] = now
        if as_journalist:
            secret_fields["is_journalist"] = True
            secret_fields["professional_verified"] = False
            secret_fields["journalist_status"] = "unverified"
            secret_fields["assigned_badge"] = ""
            secret_fields["id_card_photo"] = clean_photo
            secret_fields["phone_number"] = clean_phone
            secret_fields["location"] = clean_loc
            secret_fields["profession"] = clean_prof
            secret_fields["organization"] = clean_org
        else:
            secret_fields["is_journalist"] = False
            secret_fields["professional_verified"] = False
            secret_fields["journalist_status"] = "none"
            secret_fields["assigned_badge"] = ""

        new_enc = _encrypt_user_payload(user_id, enc_salt, secret_fields)
        updated = session.run(
            """
            MATCH (u:AppUser {id: $id})
            SET u.enc_profile = $enc_profile, u.enc_salt = $enc_salt
            RETURN u
            """,
            id=user_id,
            enc_profile=new_enc,
            enc_salt=enc_salt,
        ).single()
        session.run(
            "MATCH (u:AppUser {id: $uid})-[rel:HAS_ROLE]->(:AppRole) DELETE rel",
            uid=user_id,
        )
        if assigned_role.get("id"):
            session.run(
                """
                MATCH (u:AppUser {id: $uid}), (r:AppRole {id: $rid})
                MERGE (u)-[:HAS_ROLE]->(r)
                """,
                uid=user_id,
                rid=assigned_role["id"],
            )
        return _public_user((updated or rec)["u"])

    with _DB_LOCK:
        return _with_neo4j_retry(_op)


def update_user_profile(user_id: str, updates: dict[str, Any]) -> dict[str, Any]:
    """Update editable profile attributes; keeps name plaintext and encrypts all other info."""
    if not user_id:
        raise ValueError("Sign in required before updating profile.")
    clean_name = _clean_text(updates.get("name"), 80)
    if len(clean_name) < 2:
        raise ValueError("Full name must be at least 2 characters.")
    clean_org = _clean_text(updates.get("organization"), 100)
    clean_loc = _clean_text(updates.get("location"), 100)
    clean_lang = _clean_text(updates.get("preferred_language") or "en", 16) or "en"
    clean_website = _clean_website(updates.get("website"))
    clean_bio = " ".join(str(updates.get("bio") or "").split())[:500]
    now = int(time.time())

    with _DB_LOCK:
        with _driver().session() as session:
            existing = session.run(
                "MATCH (u:AppUser {id: $id}) RETURN u LIMIT 1",
                id=user_id,
            ).single()
            if not existing:
                raise ValueError("Account not found in Neo4j.")
            props = _node_props(existing["u"])
            enc_salt = str(props.get("enc_salt") or _b64url_encode(os.urandom(16)))
            secret_fields = _extract_encrypted_dict(props)
            secret_fields.update(
                {
                    "organization": clean_org,
                    "location": clean_loc,
                    "preferred_language": clean_lang,
                    "website": clean_website,
                    "bio": clean_bio,
                    "updated_at": now,
                }
            )
            new_enc = _encrypt_user_payload(user_id, enc_salt, secret_fields)
            rec = session.run(
                """
                MATCH (u:AppUser {id: $id})
                SET u.name = $name,
                    u.enc_salt = $enc_salt,
                    u.enc_profile = $enc_profile
                RETURN u
                """,
                id=user_id,
                name=clean_name,
                enc_salt=enc_salt,
                enc_profile=new_enc,
            ).single()
    return _public_user(rec["u"])


# ------------------------------------------------------------------ Standard HS256 JWT tokens
def create_jwt_token(user: dict[str, Any] | str, ttl_seconds: int | None = None) -> tuple[str, int]:
    """Create standard HS256 JWT token returning `(token, exp_epoch)`."""
    if isinstance(user, str):
        uid, name, role = user, "", "Member"
    else:
        uid = str(user.get("id", ""))
        name = str(user.get("name", ""))
        role = str(user.get("role", "Member"))
    ttl = jwt_ttl_seconds() if ttl_seconds is None else int(ttl_seconds)
    iat = int(time.time())
    exp = iat + ttl
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": uid,
        "name": name,
        "role": role,
        "iat": iat,
        "exp": exp,
        "jti": secrets.token_hex(8),
    }
    signing_input = (
        f"{_b64url_encode(json.dumps(header, separators=(',', ':')).encode('utf-8'))}."
        f"{_b64url_encode(json.dumps(payload, separators=(',', ':')).encode('utf-8'))}"
    )
    sig = _b64url_encode(hmac.new(_master_secret(), signing_input.encode("ascii"), hashlib.sha256).digest())
    return f"{signing_input}.{sig}", exp


def decode_jwt_token(token: str | None) -> tuple[dict[str, Any] | None, bool]:
    """Decode & verify HS256 JWT. Returns `(claims, expired)`."""
    if not token or token.count(".") != 2:
        return None, False
    try:
        header_b64, payload_b64, sig_b64 = token.split(".", 2)
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = _b64url_encode(hmac.new(_master_secret(), signing_input, hashlib.sha256).digest())
        if not hmac.compare_digest(sig_b64, expected_sig):
            return None, False
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        if header.get("alg") != "HS256" or header.get("typ") != "JWT":
            return None, False
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(claims.get("exp", 0)) <= int(time.time()):
            return None, True
        if not claims.get("sub"):
            return None, False
        return claims, False
    except Exception:
        return None, False


# Backward-compatible helpers kept for existing callers/tests
def create_session_token(user_id: str, ttl_seconds: int | None = None) -> str:
    token, _ = create_jwt_token(user_id, ttl_seconds=ttl_seconds)
    return token


def verify_session_token(token: str | None) -> str | None:
    claims, _ = decode_jwt_token(token)
    return str(claims["sub"]) if claims else None


# ------------------------------------------------------------------ Django-style Neo4j Admin Auth & User Actions
def _default_admin_credentials() -> tuple[str, str]:
    username = (os.getenv("ADMIN_USERNAME") or "admin").strip() or "admin"
    password = os.getenv("ADMIN_PASSWORD") or "admin@123"
    return username, password


def authenticate_admin(username: str, password: str) -> dict[str, Any]:
    """Authenticate administrator against Neo4j :AdminAccount (seeded with Argon2id default)."""
    clean_user = (username or "").strip()
    if not clean_user or not password:
        raise ValueError("Please enter both username and password.")
    expected_user, default_pw = _default_admin_credentials()
    now = int(time.time())

    with _DB_LOCK:
        with _driver().session() as session:
            rec = session.run(
                "MATCH (a:AdminAccount {username: $username}) RETURN a LIMIT 1",
                username=clean_user,
            ).single()
            if not rec:
                if clean_user != expected_user:
                    raise ValueError("Please enter the correct username and password for a staff account.")
                pw_hash = _hash_password(default_pw)
                rec = session.run(
                    """
                    CREATE (a:AdminAccount {
                        username: $username,
                        password_hash: $password_hash,
                        role: 'superadmin',
                        created_at: $now,
                        last_login_at: $now
                    })
                    RETURN a
                    """,
                    username=expected_user,
                    password_hash=pw_hash,
                    now=now,
                ).single()

            props = _node_props(rec["a"])
            if not _verify_password(password, str(props.get("password_hash") or "")):
                raise ValueError("Please enter the correct username and password for a staff account.")
            session.run(
                "MATCH (a:AdminAccount {username: $username}) SET a.last_login_at = $now RETURN a",
                username=clean_user,
                now=now,
            ).single()
    return {"username": clean_user, "role": "superadmin"}


def create_admin_jwt(username: str, ttl_seconds: int | None = None) -> tuple[str, int]:
    return create_jwt_token({"id": f"admin:{username}", "name": username, "role": "superadmin"}, ttl_seconds=ttl_seconds)


def decode_admin_jwt(token: str | None) -> tuple[dict[str, Any] | None, bool]:
    claims, expired = decode_jwt_token(token)
    if not claims:
        return None, expired
    sub = str(claims.get("sub") or "")
    if claims.get("role") != "superadmin" or not sub.startswith("admin:"):
        return None, False
    return claims, False


WEBSITE_FEATURES = [
    {"id": "dashboard", "label": "Dashboard", "description": "KPI telemetry and severity breakdown"},
    {"id": "live_claims", "label": "Live Claims", "description": "Real-time incoming claims feed and filters"},
    {"id": "investigation", "label": "Investigation & Live Panel", "description": "Origin tracing, live panel, and AI chat"},
    {"id": "spread_intelligence", "label": "Spread Intelligence", "description": "Cascade maps and 6-hour reach estimates"},
    {"id": "evidence_review", "label": "Evidence Review", "description": "Fact-check corpus and source indexing"},
    {"id": "human_review", "label": "Human Review & Voting", "description": "Journalist evidence submissions and voting on live unclaimed news"},
    {"id": "counter_narrative", "label": "Counter-Narrative", "description": "Rebuttal drafting and approval workflow"},
    {"id": "submit_claim", "label": "Submit Claim", "description": "Submit text or links to the verification pipeline"},
    {"id": "upload_verify", "label": "Media & File Upload", "description": "Extract and verify images, video, audio, and docs"},
    {"id": "voice_ai", "label": "Voice AI Assistant", "description": "Floating Gemini Live multilingual assistant"},
    {"id": "pull_live", "label": "Pull Live Signals", "description": "Trigger fresh feed pulls (NewsAPI, YouTube, RSS)"},
    {"id": "profile", "label": "User Profile", "description": "View and edit personal profile details"},
]

_VALID_FEATURE_IDS = {f["id"] for f in WEBSITE_FEATURES}
_VALID_PERMISSION_MODES = {"view", "view_edit"}


def _default_permissions_map(features: list[str]) -> dict[str, str]:
    return {str(fid): "view_edit" for fid in features if str(fid) in _VALID_FEATURE_IDS}


def _normalize_role_features_and_permissions(
    features: list[str] | None,
    feature_permissions: dict[str, str] | None = None,
) -> tuple[list[str], dict[str, str]]:
    selected: list[str] = []
    seen: set[str] = set()
    source_features = list(features or [])
    if not source_features and isinstance(feature_permissions, dict):
        source_features = list(feature_permissions.keys())
    for f in source_features:
        fid = str(f).strip()
        if fid in _VALID_FEATURE_IDS and fid not in seen:
            seen.add(fid)
            selected.append(fid)
    if not selected:
        raise ValueError("Select at least one website feature for this role.")

    raw_perms = feature_permissions if isinstance(feature_permissions, dict) else {}
    perms: dict[str, str] = {}
    for fid in selected:
        mode = str(raw_perms.get(fid, "view_edit")).strip().lower()
        if mode in {"view_only", "read", "readonly", "view"}:
            perms[fid] = "view"
        elif mode in {"view_edit", "edit", "read_write", "write"}:
            perms[fid] = "view_edit"
        else:
            perms[fid] = "view_edit"
    return selected, perms


_DEFAULT_ROLE_SPECS = [
    {
        "id": "role_general_citizen",
        "name": "General Citizen",
        "requires_verification": False,
        "features": [
            "dashboard",
            "live_claims",
            "investigation",
            "evidence_review",
            "submit_claim",
            "upload_verify",
            "voice_ai",
            "profile",
        ],
    },
    {
        "id": "role_professional_journalist",
        "name": "Professional Journalist",
        "requires_verification": True,
        "features": [f["id"] for f in WEBSITE_FEATURES],
    },
]


def _ensure_default_roles_in_session(session: Any, now: int) -> None:
    """Seed strictly the 2 default roles (General Citizen & Professional Journalist) when missing."""
    existing_ids = {
        _node_props(rec["r"]).get("id")
        for rec in session.run("MATCH (r:AppRole) RETURN r")
    }
    for spec in _DEFAULT_ROLE_SPECS:
        if spec["id"] in existing_ids:
            continue
        perms = _default_permissions_map(spec["features"])
        session.run(
            """
            CREATE (r:AppRole {
                id: $id,
                name: $name,
                features: $features,
                feature_permissions: $feature_permissions,
                requires_verification: $requires_verification,
                created_at: $now
            })
            RETURN r
            """,
            id=spec["id"],
            name=spec["name"],
            features=list(spec["features"]),
            feature_permissions=json.dumps(perms),
            requires_verification=bool(spec.get("requires_verification", False)),
            now=now,
        )


def _resolve_role_in_session(
    session: Any,
    now: int,
    *,
    role_id: str = "",
    as_journalist: bool = False,
) -> tuple[dict[str, Any], bool]:
    _ensure_default_roles_in_session(session, now)
    clean_rid = (role_id or "").strip()
    if clean_rid:
        rec = session.run(
            "MATCH (r:AppRole) WHERE r.id = $rid OR toLower(r.name) = $rname RETURN r LIMIT 1",
            rid=clean_rid,
            rname=clean_rid.lower(),
        ).single()
        if rec:
            parsed = _parse_role_node(rec["r"])
        else:
            fallback = next((s for s in _DEFAULT_ROLE_SPECS if s["id"] == clean_rid), None)
            if not fallback:
                raise ValueError("Selected role no longer exists. Please refresh and choose another role.")
            parsed = {
                **fallback,
                "feature_permissions": _default_permissions_map(fallback["features"]),
                "created_at": now,
            }
        needs_verif = bool(
            parsed.get("requires_verification")
            or parsed["id"] == "role_professional_journalist"
            or as_journalist
        )
        return parsed, needs_verif

    target_role_id = "role_professional_journalist" if as_journalist else "role_general_citizen"
    target_role_name = "professional journalist" if as_journalist else "general citizen"
    fallback_spec = _DEFAULT_ROLE_SPECS[1] if as_journalist else _DEFAULT_ROLE_SPECS[0]
    role_rec = session.run(
        "MATCH (r:AppRole) WHERE r.id = $rid OR toLower(r.name) = $rname RETURN r LIMIT 1",
        rid=target_role_id,
        rname=target_role_name,
    ).single()
    parsed = (
        _parse_role_node(role_rec["r"])
        if role_rec
        else {**fallback_spec, "feature_permissions": _default_permissions_map(fallback_spec["features"])}
    )
    needs_verif = bool(
        as_journalist or parsed.get("requires_verification") or parsed["id"] == "role_professional_journalist"
    )
    return parsed, needs_verif


def _parse_role_node(node: Any) -> dict[str, Any]:
    props = _node_props(node)
    raw_features = props.get("features")
    if isinstance(raw_features, str):
        try:
            raw_features = json.loads(raw_features)
        except Exception:
            raw_features = []
    if not isinstance(raw_features, list):
        raw_features = []
    features = [str(f) for f in raw_features if str(f) in _VALID_FEATURE_IDS]

    raw_perms = props.get("feature_permissions")
    if isinstance(raw_perms, str):
        try:
            raw_perms = json.loads(raw_perms)
        except Exception:
            raw_perms = {}
    if not isinstance(raw_perms, dict):
        raw_perms = {}
    perms = {
        fid: ("view" if str(raw_perms.get(fid, "view_edit")) == "view" else "view_edit")
        for fid in features
    }
    role_id = str(props.get("id", ""))
    role_name = str(props.get("name", ""))
    if "requires_verification" in props:
        req_verif = bool(props.get("requires_verification"))
    else:
        req_verif = role_id == "role_professional_journalist"
    if not req_verif and re.search(r"\b(analyst|reviewer|journalist)\b", role_name, re.I):
        req_verif = True
    return {
        "id": role_id,
        "name": role_name,
        "features": features,
        "feature_permissions": perms,
        "requires_verification": req_verif,
        "created_at": int(props.get("created_at") or 0),
    }


def admin_list_roles() -> list[dict[str, Any]]:
    """Return all :AppRole nodes from Neo4j (seeding the 2 default roles if none exist)."""
    now = int(time.time())
    with _DB_LOCK:
        records = _with_neo4j_retry(
            lambda session: (
                _ensure_default_roles_in_session(session, now),
                list(session.run("MATCH (r:AppRole) RETURN r ORDER BY coalesce(r.created_at, 0) ASC")),
            )[1]
        )
    return [_parse_role_node(r["r"]) for r in records]


def admin_create_role(
    name: str,
    features: list[str],
    feature_permissions: dict[str, str] | None = None,
    requires_verification: bool = False,
) -> dict[str, Any]:
    """Create a custom role in Neo4j with selected website features and per-feature permissions."""
    clean_name = _clean_text(name, 60)
    if len(clean_name) < 2:
        raise ValueError("Role name must be at least 2 characters.")
    selected, perms = _normalize_role_features_and_permissions(features, feature_permissions)

    now = int(time.time())
    role_id = f"role_{uuid.uuid4().hex[:12]}"
    with _DB_LOCK:
        with _driver().session() as session:
            _ensure_default_roles_in_session(session, now)
            existing = session.run(
                "MATCH (r:AppRole) WHERE toLower(r.name) = toLower($name) RETURN r LIMIT 1",
                name=clean_name,
            ).single()
            if existing:
                raise ValueError(f"A role named '{clean_name}' already exists.")
            rec = session.run(
                """
                CREATE (r:AppRole {
                    id: $id,
                    name: $name,
                    features: $features,
                    feature_permissions: $feature_permissions,
                    requires_verification: $requires_verification,
                    created_at: $now
                })
                RETURN r
                """,
                id=role_id,
                name=clean_name,
                features=selected,
                feature_permissions=json.dumps(perms),
                requires_verification=bool(requires_verification),
                now=now,
            ).single()
    return _parse_role_node(rec["r"])


def admin_update_role(
    role_id: str,
    name: str,
    features: list[str],
    feature_permissions: dict[str, str] | None = None,
    requires_verification: bool | None = None,
) -> dict[str, Any]:
    clean_id = (role_id or "").strip()
    clean_name = _clean_text(name, 60)
    if not clean_id:
        raise ValueError("Role ID is required.")
    if len(clean_name) < 2:
        raise ValueError("Role name must be at least 2 characters.")
    selected, perms = _normalize_role_features_and_permissions(features, feature_permissions)
    req_verif = (
        bool(requires_verification)
        if requires_verification is not None
        else (clean_id == "role_professional_journalist")
    )

    with _DB_LOCK:
        with _driver().session() as session:
            rec = session.run(
                """
                MATCH (r:AppRole {id: $id})
                SET r.name = $name,
                    r.features = $features,
                    r.feature_permissions = $feature_permissions,
                    r.requires_verification = $requires_verification
                RETURN r
                """,
                id=clean_id,
                name=clean_name,
                features=selected,
                feature_permissions=json.dumps(perms),
                requires_verification=req_verif,
            ).single()
            if not rec:
                raise ValueError("Role not found.")
    return _parse_role_node(rec["r"])


def admin_delete_role(role_id: str) -> None:
    clean_id = (role_id or "").strip()
    if not clean_id:
        raise ValueError("Role ID is required.")
    with _DB_LOCK:
        with _driver().session() as session:
            session.run("MATCH (r:AppRole {id: $id}) DETACH DELETE r", id=clean_id)


def admin_list_users() -> list[dict[str, Any]]:
    """Return all registered :AppUser records from Neo4j, newest first."""
    with _DB_LOCK:
        with _driver().session() as session:
            records = list(
                session.run("MATCH (u:AppUser) RETURN u ORDER BY coalesce(u.created_at, 0) DESC")
            )
    return [_public_user(r["u"]) for r in records]


ADMIN_USER_ACTIONS = {
    "activate_users": "Activate selected users",
    "suspend_users": "Suspend selected users",
    "delete_users": "Delete selected users",
}


def admin_available_actions() -> list[dict[str, str]]:
    """Return Neo4j role assignment actions (2 default + any custom) plus status actions."""
    items = [{"value": f"assign_role:{r['id']}", "label": f"Assign role: {r['name']}"} for r in admin_list_roles()]
    items.extend({"value": k, "label": v} for k, v in ADMIN_USER_ACTIONS.items())
    return items


def admin_execute_user_action(
    user_ids: list[str],
    action: str,
    assigned_badge: str = "",
) -> dict[str, Any]:
    """Apply role assignment (+ optional profession badge) or account status action in Neo4j."""
    clean_ids = [str(uid).strip() for uid in (user_ids or []) if str(uid).strip()]
    if not clean_ids:
        raise ValueError("Select at least one user row to run an action.")

    now = int(time.time())
    target_role: dict[str, Any] | None = None
    if action.startswith("assign_role:"):
        role_id = action.split(":", 1)[1].strip()
        with _DB_LOCK:
            with _driver().session() as session:
                _ensure_default_roles_in_session(session, now)
                rrec = session.run("MATCH (r:AppRole {id: $id}) RETURN r LIMIT 1", id=role_id).single()
        if not rrec:
            raise ValueError("Selected role no longer exists.")
        target_role = _parse_role_node(rrec["r"])
    elif action not in ADMIN_USER_ACTIONS:
        raise ValueError("Choose a valid action from the dropdown.")

    clean_badge = _clean_text(assigned_badge, 80)
    affected = 0

    with _DB_LOCK:
        with _driver().session() as session:
            if action == "delete_users":
                res = session.run(
                    "MATCH (u:AppUser) WHERE u.id IN $ids WITH u, u.id AS uid DETACH DELETE u RETURN count(uid) AS c",
                    ids=clean_ids,
                ).single()
                affected = int(res["c"]) if res else len(clean_ids)
            else:
                records = list(
                    session.run("MATCH (u:AppUser) WHERE u.id IN $ids RETURN u", ids=clean_ids)
                )
                for rec in records:
                    props = _node_props(rec["u"])
                    uid = str(props["id"])
                    enc_salt = str(props.get("enc_salt") or _b64url_encode(os.urandom(16)))
                    secret_fields = _extract_encrypted_dict(props)
                    if target_role is not None:
                        secret_fields["role"] = target_role["name"]
                        secret_fields["assigned_role_id"] = target_role["id"]
                        secret_fields["allowed_features"] = list(target_role["features"])
                        secret_fields["feature_permissions"] = dict(
                            target_role.get("feature_permissions")
                            or _default_permissions_map(target_role["features"])
                        )
                        is_citizen_role = (
                            target_role["id"] == "role_general_citizen"
                            or target_role["name"].strip().lower() == "general citizen"
                        )
                        if is_citizen_role and not clean_badge:
                            secret_fields["professional_verified"] = False
                            secret_fields["assigned_badge"] = ""
                            if secret_fields.get("is_journalist"):
                                secret_fields["journalist_status"] = "unverified"
                        else:
                            secret_fields["professional_verified"] = True
                            secret_fields["journalist_status"] = "verified"
                            badge_value = (
                                clean_badge
                                or _clean_text(secret_fields.get("profession"), 80)
                                or target_role["name"]
                            )
                            secret_fields["assigned_badge"] = badge_value

                        session.run(
                            """
                            MATCH (u:AppUser {id: $uid})
                            OPTIONAL MATCH (u)-[rel:HAS_ROLE]->(:AppRole)
                            DELETE rel
                            WITH u
                            MATCH (r:AppRole {id: $rid})
                            MERGE (u)-[:HAS_ROLE]->(r)
                            """,
                            uid=uid,
                            rid=target_role["id"],
                        )
                    elif action == "activate_users":
                        secret_fields["account_status"] = "active"
                    elif action == "suspend_users":
                        secret_fields["account_status"] = "suspended"
                    secret_fields["updated_at"] = now
                    new_enc = _encrypt_user_payload(uid, enc_salt, secret_fields)
                    session.run(
                        "MATCH (u:AppUser {id: $id}) SET u.enc_salt = $enc_salt, u.enc_profile = $enc_profile RETURN u",
                        id=uid,
                        enc_salt=enc_salt,
                        enc_profile=new_enc,
                    ).single()
                    affected += 1

    return {"affected": affected, "action": action, "users": admin_list_users()}


def _env_var(name: str) -> str:
    val = (os.getenv(name) or "").strip()
    if val:
        return val
    try:
        from dotenv import dotenv_values

        here = Path(__file__).resolve().parent
        for env_path in (here / ".env", here.parent / ".env"):
            if env_path.exists():
                loaded = dotenv_values(env_path)
                cand = str(loaded.get(name) or "").strip()
                if cand:
                    return cand
    except Exception:
        pass
    return ""


def google_oauth_config(origin_url: str = "") -> dict[str, str]:
    client_id = _env_var("GOOGLE_CLIENT_ID") or _env_var("GOOGLE_OAUTH_CLIENT_ID")
    client_secret = _env_var("GOOGLE_CLIENT_SECRET") or _env_var("GOOGLE_OAUTH_CLIENT_SECRET")
    explicit_redirect = _env_var("GOOGLE_REDIRECT_URI")
    base_origin = (origin_url or "http://localhost:3000").rstrip("/")
    redirect_uri = explicit_redirect or f"{base_origin}/api/auth/google/callback"
    return {
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "enabled": "1" if (client_id and client_secret) else "",
    }


def build_google_authorize_url(client_id: str, redirect_uri: str, state: str) -> str:
    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "online",
            "prompt": "select_account",
        }
    )
    return f"https://accounts.google.com/o/oauth2/v2/auth?{params}"


def exchange_google_code(code: str, client_id: str, client_secret: str, redirect_uri: str) -> dict[str, Any]:
    body = urllib.parse.urlencode(
        {
            "code": code,
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        }
    ).encode("utf-8")
    token_req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(token_req, timeout=15) as resp:
        token_data = json.loads(resp.read().decode("utf-8"))
    access_token = token_data.get("access_token")
    if not access_token:
        raise ValueError("Google did not return an access token.")

    info_req = urllib.request.Request(
        "https://openidconnect.googleapis.com/v1/userinfo",
        headers={"Authorization": f"Bearer {access_token}"},
        method="GET",
    )
    with urllib.request.urlopen(info_req, timeout=15) as resp:
        profile = json.loads(resp.read().decode("utf-8"))
    if not profile.get("email"):
        raise ValueError("Google account did not share an email address.")
    if profile.get("email_verified") is False:
        raise ValueError("Please verify your email address with Google before signing in.")
    return profile
