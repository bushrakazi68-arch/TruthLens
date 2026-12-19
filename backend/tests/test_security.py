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
            self.assertIn("not authorized for this role", ctx1.exception.detail.lower())

            # View-only permission -> 403 on write
            with self.assertRaises(HTTPException) as ctx2:
                security.require_feature_access(req, resp, "evidence_review", require_edit=True)
            self.assertEqual(ctx2.exception.status_code, 403)
            self.assertIn("view-only", ctx2.exception.detail.lower())

            # Both denied attempts were recorded in system audit logs
            denied_logs = security.list_system_audit_logs(limit=10, action_filter="access.denied")
            self.assertEqual(len(denied_logs), 2)

            # View-only permission -> allowed on read
            actor = security.require_feature_access(req, resp, "evidence_review", require_edit=False)
            self.assertEqual(actor["role"], "Analyst")

    def test_endpoints_return_403_for_wrong_role_and_view_only(self):
        from fastapi.testclient import TestClient
        import main as app_main

        citizen = {
            "id": "u-cit",
            "name": "Citizen User",
            "email": "citizen@example.org",
            "role": "General Citizen",
            "allowed_features": [
                "dashboard",
                "live_claims",
                "investigation",
                "evidence_review",
                "submit_claim",
                "upload_verify",
                "voice_ai",
                "profile",
            ],
            "feature_permissions": {
                "dashboard": "view",
                "live_claims": "view",
                "investigation": "view",
                "evidence_review": "view",
                "submit_claim": "view",
                "upload_verify": "view",
                "voice_ai": "view",
                "profile": "view",
            },
        }
        tok, _ = auth.create_jwt_token(citizen)
        client = TestClient(app_main.app)
        cookies = {auth.SESSION_COOKIE_NAME: tok}

        with mock.patch.object(auth, "get_user_by_id", return_value=citizen):
            # Missing feature -> 403
            r1 = client.post("/api/ingest/bulk/background", cookies=cookies)
            self.assertEqual(r1.status_code, 403, r1.text)
            self.assertIn("not authorized for this role", r1.json()["detail"].lower())

            r2 = client.post("/api/claims/predict-spread?claim=test", cookies=cookies)
            self.assertEqual(r2.status_code, 403, r2.text)

            r3 = client.post("/api/claims/c1/publish", cookies=cookies)
            self.assertEqual(r3.status_code, 403, r3.text)

            r4 = client.post("/api/claims/c1/review?approved=true", cookies=cookies)
            self.assertEqual(r4.status_code, 403, r4.text)

            r5 = client.get("/api/review-queue/items", cookies=cookies)
            self.assertEqual(r5.status_code, 403, r5.text)

            # View-only permission on edit routes -> 403
            r6 = client.post("/api/ingest?text=hello", cookies=cookies)
            self.assertEqual(r6.status_code, 403, r6.text)

            r7 = client.post("/api/ingest/media", json={"note": "hi"}, cookies=cookies)
            self.assertEqual(r7.status_code, 403, r7.text)

            r8 = client.post("/api/evidence?text=proof", cookies=cookies)
            self.assertEqual(r8.status_code, 403, r8.text)

            r9 = client.post("/api/live-investigation/start", json={"headline": "Breaking claim"}, cookies=cookies)
            self.assertEqual(r9.status_code, 403, r9.text)

            r10 = client.put("/api/auth/profile", json={"name": "Citizen Updated"}, cookies=cookies)
            self.assertEqual(r10.status_code, 403, r10.text)

            # Role missing voice_ai / evidence / profile / investigation -> 403
            minimal = {**citizen, "allowed_features": ["live_claims"], "feature_permissions": {"live_claims": "view"}}
            minimal_tok, _ = auth.create_jwt_token(minimal)
            with mock.patch.object(auth, "get_user_by_id", return_value=minimal):
                r11 = client.get("/api/voice/tools", cookies={auth.SESSION_COOKIE_NAME: minimal_tok})
                self.assertEqual(r11.status_code, 403, r11.text)

                r12 = client.get("/api/evidence", cookies={auth.SESSION_COOKIE_NAME: minimal_tok})
                self.assertEqual(r12.status_code, 403, r12.text)

                r13 = client.get("/api/auth/profile", cookies={auth.SESSION_COOKIE_NAME: minimal_tok})
                self.assertEqual(r13.status_code, 403, r13.text)

                r14 = client.get("/api/live-investigation/by-claim/c1", cookies={auth.SESSION_COOKIE_NAME: minimal_tok})
                self.assertEqual(r14.status_code, 403, r14.text)


if __name__ == "__main__":
    unittest.main()
