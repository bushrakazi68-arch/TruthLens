import sys
import unittest
from pathlib import Path
from unittest import mock

from fastapi import HTTPException
from starlette.requests import Request
from starlette.responses import Response

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
import security  # noqa: E402


def _fake_request(path: str = "/api/claims", method: str = "POST", cookies: dict | None = None) -> Request:
    cookie_header = "; ".join(f"{k}={v}" for k, v in (cookies or {}).items())
    headers = [(b"cookie", cookie_header.encode("utf-8"))] if cookie_header else []
    scope = {
        "type": "http",
        "method": method,
        "path": path,
        "headers": headers,
        "client": ("127.0.0.1", 12345),
    }
    return Request(scope)


class SecurityLayerTests(unittest.TestCase):
    def setUp(self):
        security.rate_limiter.reset()
        with security._AUDIT_LOCK:
            security._AUDIT_MEMORY.clear()

    def test_secret_redaction(self):
        raw = "Authorization: Bearer abc.def.ghi api_key=my_secret_123 password=hunter2 gsk_1234567890abcdef1234"
        out = security.redact_secrets(raw)
        self.assertNotIn("abc.def.ghi", out)
        self.assertNotIn("my_secret_123", out)
        self.assertNotIn("hunter2", out)
        self.assertNotIn("gsk_1234567890abcdef1234", out)
        self.assertIn("[REDACTED]", out)

    def test_rate_limiter_enforces_limit(self):
        lim = security.SlidingWindowRateLimiter()
        for _ in range(3):
            ok, retry = lim.allow("auth_login", "10.0.0.1", 3, 60)
            self.assertTrue(ok)
            self.assertEqual(retry, 0)
        ok, retry = lim.allow("auth_login", "10.0.0.1", 3, 60)
        self.assertFalse(ok)
        self.assertGreaterEqual(retry, 1)
        # Different IP still allowed
        ok_other, _ = lim.allow("auth_login", "10.0.0.2", 3, 60)
        self.assertTrue(ok_other)

    def test_system_audit_log_records_and_filters(self):
        offline_driver = mock.Mock()
        offline_driver.session.side_effect = RuntimeError("offline")
        with mock.patch("graph.neo4j_client.driver", offline_driver):
            security.record_system_audit(
                actor="analyst@news.in",
                role="Analyst",
                action="evidence.create",
                target="doc-1",
                details="Indexed password=should_hide evidence",
            )
            security.record_system_audit(
                actor="admin",
                role="admin",
                action="admin.role_create",
                target="Reviewer",
                details="Created Reviewer role",
            )
            all_logs = security.list_system_audit_logs(limit=10)
            self.assertEqual(len(all_logs), 2)
            self.assertNotIn("should_hide", all_logs[1]["details"])
            filtered = security.list_system_audit_logs(limit=10, action_filter="role_create")
            self.assertEqual(len(filtered), 1)
            self.assertEqual(filtered[0]["actor"], "admin")

    def test_rbac_returns_403_for_wrong_role_and_view_only_role(self):
        analyst = {
            "id": "u1",
            "name": "Asha",
            "role": "Analyst",
            "allowed_features": ["dashboard", "evidence_review"],
            "feature_permissions": {"dashboard": "view", "evidence_review": "view"},
        }
        tok, _ = auth.create_jwt_token(analyst)
        req = _fake_request(cookies={auth.SESSION_COOKIE_NAME: tok})
        resp = Response()

        with mock.patch.object(auth, "get_user_by_id", return_value=analyst):
            # Missing feature -> 403
            with self.assertRaises(HTTPException) as ctx1:
                security.require_feature_access(req, resp, "counter_narrative", require_edit=True)
            self.assertEqual(ctx1.exception.status_code, 403)

            # View-only permission -> 403 on write
            with self.assertRaises(HTTPException) as ctx2:
                security.require_feature_access(req, resp, "evidence_review", require_edit=True)
            self.assertEqual(ctx2.exception.status_code, 403)

            # View-only permission -> allowed on read
            actor = security.require_feature_access(req, resp, "evidence_review", require_edit=False)
            self.assertEqual(actor["role"], "Analyst")


if __name__ == "__main__":
    unittest.main()
