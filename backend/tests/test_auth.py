import sys
import unittest
from pathlib import Path
from unittest import mock

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402


class _FakeResult:
    def __init__(self, row=None):
        self._row = row

    def single(self):
        return self._row


class _FakeSession:
    def __init__(self, users_by_id: dict, admins_by_name: dict, roles_by_id: dict):
        self._users = users_by_id
        self._admins = admins_by_name
        self._roles = roles_by_id

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def run(self, query: str, **params):
        q = " ".join(query.split())
        if q.startswith("CREATE CONSTRAINT"):
            return _FakeResult(None)
        if "MATCH (a:AdminAccount {username: $username}) RETURN a LIMIT 1" in q:
            a = self._admins.get(params.get("username"))
            return _FakeResult({"a": dict(a)} if a else None)
        if q.startswith("CREATE (a:AdminAccount"):
            node = {
                "username": params["username"],
                "password_hash": params["password_hash"],
                "role": "superadmin",
                "created_at": params["now"],
                "last_login_at": params["now"],
            }
            self._admins[node["username"]] = node
            return _FakeResult({"a": dict(node)})
        if "MATCH (a:AdminAccount {username: $username}) SET a.last_login_at" in q:
            a = self._admins.get(params.get("username"))
            if a:
                a["last_login_at"] = params["now"]
                return _FakeResult({"a": dict(a)})
            return _FakeResult(None)
        if "MATCH (u:AppUser) RETURN u ORDER BY" in q:
            ordered = sorted(self._users.values(), key=lambda x: x.get("created_at", 0), reverse=True)
            return [{"u": dict(u)} for u in ordered]
        if "MATCH (u:AppUser) WHERE u.id IN $ids WITH u" in q and "DETACH DELETE u" in q:
            ids = set(params.get("ids") or [])
            removed = [uid for uid in list(self._users.keys()) if uid in ids]
            for uid in removed:
                del self._users[uid]
            return _FakeResult({"c": len(removed)})
        if "MATCH (u:AppUser) WHERE u.id IN $ids RETURN u" in q:
            ids = set(params.get("ids") or [])
            return [{"u": dict(self._users[uid])} for uid in self._users if uid in ids]
        if "SET u.enc_salt = $enc_salt, u.enc_profile = $enc_profile RETURN u" in q:
            u = self._users.get(params["id"])
            if u:
                u["enc_salt"] = params["enc_salt"]
                u["enc_profile"] = params["enc_profile"]
                return _FakeResult({"u": dict(u)})
            return _FakeResult(None)
        if "MATCH (u:AppUser {email_hash: $email_hash}) RETURN u LIMIT 1" in q:
            eh = params.get("email_hash")
            for u in self._users.values():
                if u["email_hash"] == eh:
                    return _FakeResult({"u": dict(u)})
            return _FakeResult(None)
        if "MATCH (u:AppUser {id: $id}) RETURN u LIMIT 1" in q:
            u = self._users.get(params.get("id"))
            return _FakeResult({"u": dict(u)} if u else None)
        if q.startswith("CREATE (u:AppUser"):
            node = {
                "id": params["id"],
                "name": params["name"],
                "email_hash": params["email_hash"],
                "password_hash": params.get("password_hash"),
                "enc_salt": params["enc_salt"],
                "enc_profile": params["enc_profile"],
                "created_at": params["now"],
            }
            self._users[node["id"]] = node
            return _FakeResult({"u": dict(node)})
        if "SET u.enc_profile = $enc_profile" in q and "SET u.name = CASE" not in q and "SET u.name = $name" not in q:
            u = self._users.get(params["id"])
            if u:
                u["enc_profile"] = params["enc_profile"]
                return _FakeResult({"u": dict(u)})
            return _FakeResult(None)
        if "SET u.name = CASE" in q:
            u = self._users.get(params["id"])
            if u:
                if not u.get("name"):
                    u["name"] = params["name"]
                u["enc_profile"] = params["enc_profile"]
                return _FakeResult({"u": dict(u)})
            return _FakeResult(None)
        if "SET u.name = $name" in q:
            u = self._users.get(params["id"])
            if not u:
                return _FakeResult(None)
            u["name"] = params["name"]
            u["enc_salt"] = params["enc_salt"]
            u["enc_profile"] = params["enc_profile"]
            return _FakeResult({"u": dict(u)})
        if "WHERE r.id = $rid OR toLower(r.name) = $rname" in q:
            rid = str(params.get("rid") or "")
            rname = str(params.get("rname") or "").lower()
            for r in self._roles.values():
                if r.get("id") == rid or r.get("name", "").lower() == rname:
                    return _FakeResult({"r": dict(r)})
            return _FakeResult(None)
        if "WHERE r.id = 'role_general_citizen'" in q:
            for r in self._roles.values():
                if r.get("id") == "role_general_citizen" or r.get("name", "").lower() == "general citizen":
                    return _FakeResult({"r": dict(r)})
            return _FakeResult(None)
        if q.strip() == "MATCH (r:AppRole) RETURN r":
            return [{"r": dict(r)} for r in self._roles.values()]
        if "MATCH (r:AppRole) RETURN r ORDER BY" in q:
            ordered = sorted(self._roles.values(), key=lambda x: x.get("created_at", 0), reverse=True)
            return [{"r": dict(r)} for r in ordered]
        if "MATCH (r:AppRole) WHERE toLower(r.name) = toLower($name)" in q:
            nm = str(params.get("name", "")).lower()
            for r in self._roles.values():
                if r["name"].lower() == nm:
                    return _FakeResult({"r": dict(r)})
            return _FakeResult(None)
        if q.startswith("CREATE (r:AppRole"):
            node = {
                "id": params["id"],
                "name": params["name"],
                "features": list(params["features"]),
                "feature_permissions": params.get("feature_permissions", "{}"),
                "requires_verification": bool(params.get("requires_verification", False)),
                "created_at": params["now"],
            }
            self._roles[node["id"]] = node
            return _FakeResult({"r": dict(node)})
        if "SET r.name = $name" in q and "r.features = $features" in q:
            r = self._roles.get(params.get("id"))
            if not r:
                return _FakeResult(None)
            r["name"] = params["name"]
            r["features"] = list(params["features"])
            if "feature_permissions" in params:
                r["feature_permissions"] = params["feature_permissions"]
            if "requires_verification" in params:
                r["requires_verification"] = bool(params["requires_verification"])
            return _FakeResult({"r": dict(r)})
        if "MATCH (r:AppRole {id: $id}) RETURN r LIMIT 1" in q:
            r = self._roles.get(params.get("id"))
            return _FakeResult({"r": dict(r)} if r else None)
        if "MATCH (r:AppRole {id: $id}) DETACH DELETE r" in q:
            self._roles.pop(params.get("id"), None)
            return _FakeResult(None)
        if "MERGE (u)-[:HAS_ROLE]->(r)" in q or "DELETE rel" in q:
            return _FakeResult(None)
        raise AssertionError(f"Unhandled Cypher in fake driver: {q}")


class _FakeDriver:
    def __init__(self):
        self.users_by_id = {}
        self.admins_by_name = {}
        self.roles_by_id = {}

    def session(self):
        return _FakeSession(self.users_by_id, self.admins_by_name, self.roles_by_id)


class AuthArgon2AndJwtTests(unittest.TestCase):
    def setUp(self):
        self.fake_driver = _FakeDriver()
        self.patcher = mock.patch.object(auth, "neo4j_driver", self.fake_driver)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_argon2id_hashing_and_encrypted_neo4j_fields_except_name(self):
        user = auth.register_local_user(
            name="Aarav Sharma",
            email="Aarav@Example.org",
            password="SecurePass123",
            organization="Civic Reader",
        )
        raw_node = self.fake_driver.users_by_id[user["id"]]
        self.assertEqual(raw_node["name"], "Aarav Sharma")
        self.assertTrue(raw_node["password_hash"].startswith("$argon2id$"))
        self.assertTrue(raw_node["enc_profile"].startswith("argon2id-aesgcm:"))

        # Plaintext sensitive fields must not appear on the stored Neo4j node
        serialized = repr(raw_node)
        self.assertNotIn("aarav@example.org", serialized)
        self.assertNotIn("Civic Reader", serialized)
        self.assertNotIn("SecurePass123", serialized)

        authed = auth.authenticate_local_user("aarav@example.org", "SecurePass123")
        self.assertEqual(authed["email"], "aarav@example.org")

        updated = auth.update_user_profile(
            user["id"],
            {
                "name": "Aarav K. Sharma",
                "role": "Admin",  # locked
                "organization": "TruthLens Bureau",
                "location": "Pune, India",
                "preferred_language": "mr",
                "website": "truthlens.example.org",
                "bio": "Following regional coverage.",
            },
        )
        self.assertEqual(updated["name"], "Aarav K. Sharma")
        self.assertEqual(updated["role"], "General Citizen")
        self.assertEqual(updated["website"], "https://truthlens.example.org")
        self.assertEqual(self.fake_driver.users_by_id[user["id"]]["name"], "Aarav K. Sharma")
        self.assertNotIn("TruthLens Bureau", repr(self.fake_driver.users_by_id[user["id"]]))

    def test_journalist_registration_requires_five_fields_and_starts_unverified(self):
        with self.assertRaises(ValueError):
            auth.register_local_user(
                name="Priya Nair",
                email="priya@news.in",
                password="SecurePass123",
                is_journalist=True,
                phone_number="+91 98765 43210",
            )

        journalist = auth.register_local_user(
            name="Priya Nair",
            email="priya@news.in",
            password="SecurePass123",
            is_journalist=True,
            id_card_photo="data:image/png;base64,iVBORw0KGgo=",
            phone_number="+91 98765 43210",
            location="Kochi, Kerala",
            profession="Investigative Reporter",
            organization="Deccan Chronicle",
        )
        raw_node = self.fake_driver.users_by_id[journalist["id"]]
        self.assertEqual(raw_node["name"], "Priya Nair")
        self.assertNotIn("Investigative Reporter", repr(raw_node))
        self.assertNotIn("98765", repr(raw_node))
        self.assertNotIn("iVBORw0KGgo", repr(raw_node))

        fetched = auth.get_user_by_id(journalist["id"])
        self.assertEqual(fetched["role"], "Professional Journalist")
        self.assertEqual(fetched["assigned_role_id"], "role_professional_journalist")
        self.assertIn("human_review", fetched["allowed_features"])
        self.assertTrue(fetched["is_journalist"])
        self.assertFalse(fetched["professional_verified"])
        self.assertEqual(fetched["journalist_status"], "unverified")
        self.assertEqual(fetched["profession"], "Investigative Reporter")
        self.assertEqual(fetched["location"], "Kochi, Kerala")
        self.assertEqual(fetched["organization"], "Deccan Chronicle")
        self.assertEqual(fetched["phone_number"], "+919876543210")

        res = auth.admin_execute_user_action(
            [journalist["id"]],
            "assign_role:role_professional_journalist",
            assigned_badge="Senior Investigative Correspondent",
        )
        self.assertEqual(res["affected"], 1)
        verified_user = auth.get_user_by_id(journalist["id"])
        self.assertEqual(verified_user["role"], "Professional Journalist")
        self.assertTrue(verified_user["professional_verified"])
        self.assertEqual(verified_user["journalist_status"], "verified")
        self.assertEqual(verified_user["assigned_badge"], "Senior Investigative Correspondent")

    def test_jwt_token_expiration_logs_user_out(self):
        token, exp = auth.create_jwt_token({"id": "usr_123", "name": "Priya", "role": "Journalist"}, ttl_seconds=120)
        self.assertEqual(token.count("."), 2)
        claims, expired = auth.decode_jwt_token(token)
        self.assertFalse(expired)
        self.assertEqual(claims["sub"], "usr_123")
        self.assertEqual(claims["exp"], exp)

        expired_tok, _ = auth.create_jwt_token({"id": "usr_123", "name": "Priya"}, ttl_seconds=-10)
        claims_exp, is_expired = auth.decode_jwt_token(expired_tok)
        self.assertIsNone(claims_exp)
        self.assertTrue(is_expired)

        tampered = token[:-4] + "XXXX"
        claims_bad, bad_exp = auth.decode_jwt_token(tampered)
        self.assertIsNone(claims_bad)
        self.assertFalse(bad_exp)

    def test_django_admin_auth_and_bulk_user_actions(self):
        with self.assertRaises(ValueError):
            auth.authenticate_admin("admin", "wrong")

        admin = auth.authenticate_admin("admin", "admin@123")
        self.assertEqual(admin["username"], "admin")
        self.assertTrue(self.fake_driver.admins_by_name["admin"]["password_hash"].startswith("$argon2id$"))

        admin_tok, _ = auth.create_admin_jwt("admin")
        claims, expired = auth.decode_admin_jwt(admin_tok)
        self.assertFalse(expired)
        self.assertEqual(claims["role"], "superadmin")

        user_tok, _ = auth.create_jwt_token({"id": "usr_1", "name": "Asjad Khan", "role": "Member"})
        bad_admin, _ = auth.decode_admin_jwt(user_tok)
        self.assertIsNone(bad_admin)

        u1 = auth.register_local_user("User One", "one@example.org", "SecurePass123")
        u2 = auth.register_local_user("User Two", "two@example.org", "SecurePass123")

        listed = auth.admin_list_users()
        self.assertEqual(len(listed), 2)

        res1 = auth.admin_execute_user_action(
            [u1["id"]],
            "assign_role:role_professional_journalist",
            assigned_badge="Verified Desk Editor",
        )
        self.assertEqual(res1["affected"], 1)
        verified_u1 = auth.get_user_by_id(u1["id"])
        self.assertTrue(verified_u1["professional_verified"])
        self.assertEqual(verified_u1["role"], "Professional Journalist")
        self.assertEqual(verified_u1["assigned_badge"], "Verified Desk Editor")

        auth.admin_execute_user_action([u2["id"]], "suspend_users")
        self.assertIsNone(auth.get_user_by_id(u2["id"]))
        with self.assertRaises(ValueError):
            auth.authenticate_local_user("two@example.org", "SecurePass123")

        auth.admin_execute_user_action([u2["id"]], "activate_users")
        self.assertIsNotNone(auth.get_user_by_id(u2["id"]))

        res_del = auth.admin_execute_user_action([u2["id"]], "delete_users")
        self.assertEqual(res_del["affected"], 1)
        self.assertEqual(len(res_del["users"]), 1)

    def test_default_two_roles_custom_role_creation_and_assignment_via_actions(self):
        roles = auth.admin_list_roles()
        self.assertEqual([r["name"] for r in roles], ["General Citizen", "Professional Journalist"])

        with self.assertRaises(ValueError):
            auth.admin_create_role("NoFeatures", [])

        role = auth.admin_create_role(
            "Fact Reviewer",
            ["dashboard", "live_claims", "evidence_review"],
            feature_permissions={
                "dashboard": "view",
                "live_claims": "view",
                "evidence_review": "view_edit",
            },
        )
        self.assertEqual(role["name"], "Fact Reviewer")
        self.assertEqual(role["features"], ["dashboard", "live_claims", "evidence_review"])
        self.assertEqual(
            role["feature_permissions"],
            {"dashboard": "view", "live_claims": "view", "evidence_review": "view_edit"},
        )

        updated_role = auth.admin_update_role(
            role["id"],
            "Senior Fact Reviewer",
            ["dashboard", "live_claims"],
            feature_permissions={"dashboard": "view", "live_claims": "view_edit"},
        )
        self.assertEqual(updated_role["name"], "Senior Fact Reviewer")
        self.assertEqual(updated_role["features"], ["dashboard", "live_claims"])
        self.assertEqual(
            updated_role["feature_permissions"],
            {"dashboard": "view", "live_claims": "view_edit"},
        )

        actions = auth.admin_available_actions()
        self.assertTrue(any(a["value"] == f"assign_role:{role['id']}" and "Senior Fact Reviewer" in a["label"] for a in actions))

        u1 = auth.register_local_user("Meera Patel", "meera@news.in", "SecurePass123")
        res = auth.admin_execute_user_action([u1["id"]], f"assign_role:{role['id']}", assigned_badge="Senior Fact Reviewer")
        self.assertEqual(res["affected"], 1)
        updated = auth.get_user_by_id(u1["id"])
        self.assertEqual(updated["role"], "Senior Fact Reviewer")
        self.assertEqual(updated["allowed_features"], ["dashboard", "live_claims"])
        self.assertEqual(
            updated["feature_permissions"],
            {"dashboard": "view", "live_claims": "view_edit"},
        )
        self.assertEqual(updated["assigned_badge"], "Senior Fact Reviewer")

        auth.admin_delete_role(role["id"])
        self.assertEqual(len(auth.admin_list_roles()), 2)

    def test_defunct_neo4j_connection_retries_cleanly(self):
        attempts = {"count": 0}

        def flaky_op(session):
            attempts["count"] += 1
            if attempts["count"] == 1:
                raise OSError("Failed to read from defunct connection IPv4Address(('34.126.64.110', 7687))")
            return "recovered"

        res = auth._with_neo4j_retry(flaky_op)
        self.assertEqual(res, "recovered")
        self.assertEqual(attempts["count"], 2)

    def test_post_signin_role_selection_civilian_or_journalist(self):
        g_user = auth.upsert_google_user("ananya@news.in", "Ananya Rao", "google_sub_1")
        self.assertFalse(g_user["role_selection_done"])
        self.assertEqual(g_user["role"], "General Citizen")

        civ = auth.select_user_role(g_user["id"], "civilian")
        self.assertTrue(civ["role_selection_done"])
        self.assertEqual(civ["role"], "General Citizen")
        self.assertFalse(civ["is_journalist"])

        with self.assertRaises(ValueError):
            auth.select_user_role(g_user["id"], "journalist", phone_number="+919820012345")

        pro = auth.select_user_role(
            g_user["id"],
            "journalist",
            id_card_photo="data:image/png;base64,iVBORw0KGgo=",
            phone_number="+91 98200 12345",
            location="Bengaluru, Karnataka",
            profession="Senior Correspondent",
            organization="Deccan Herald",
        )
        self.assertTrue(pro["role_selection_done"])
        self.assertEqual(pro["role"], "Professional Journalist")
        self.assertTrue(pro["is_journalist"])
        self.assertFalse(pro["professional_verified"])
        self.assertEqual(pro["journalist_status"], "unverified")
        self.assertEqual(pro["profession"], "Senior Correspondent")

    def test_custom_admin_role_propagates_to_manual_signup_and_google_role_selection(self):
        custom = auth.admin_create_role(
            "Community Contributor",
            ["dashboard", "live_claims", "investigation"],
            feature_permissions={"dashboard": "view", "live_claims": "view", "investigation": "view_edit"},
            requires_verification=False,
        )
        verif_role = auth.admin_create_role(
            "Analyst",
            ["dashboard", "human_review"],
            feature_permissions={"dashboard": "view", "human_review": "view_edit"},
            requires_verification=False,
        )

        # Manual registration picking the custom non-verification role
        manual_user = auth.register_local_user(
            "Kavita Nair",
            "kavita@news.in",
            "SecurePass123",
            role_id=custom["id"],
        )
        self.assertEqual(manual_user["role"], "Community Contributor")
        self.assertEqual(manual_user["assigned_role_id"], custom["id"])
        self.assertEqual(manual_user["allowed_features"], ["dashboard", "live_claims", "investigation"])
        self.assertEqual(
            manual_user["feature_permissions"],
            {"dashboard": "view", "live_claims": "view", "investigation": "view_edit"},
        )
        self.assertFalse(manual_user["is_journalist"])

        # Google Sign-In user choosing Analyst role automatically requires verification form
        g2 = auth.upsert_google_user("rohan@stringer.in", "Rohan Deshmukh", "google_sub_2")
        with self.assertRaises(ValueError):
            auth.select_user_role(g2["id"], role_id=verif_role["id"])
        selected = auth.select_user_role(
            g2["id"],
            role_id=verif_role["id"],
            id_card_photo="data:image/png;base64,iVBORw0KGgo=",
            location="Pune, Maharashtra",
            profession="Data Analyst",
            organization="Loksatta",
        )
        self.assertEqual(selected["role"], "Analyst")
        self.assertTrue(selected["is_journalist"])
        self.assertEqual(selected["allowed_features"], ["dashboard", "human_review"])

        # Updating the role to view-only must immediately take effect for existing users
        auth.admin_update_role(
            verif_role["id"],
            "Analyst",
            ["dashboard", "human_review"],
            feature_permissions={"dashboard": "view", "human_review": "view"},
        )
        refreshed = auth.get_user_by_id(g2["id"])
        self.assertEqual(refreshed["feature_permissions"]["human_review"], "view")


if __name__ == "__main__":
    unittest.main()
