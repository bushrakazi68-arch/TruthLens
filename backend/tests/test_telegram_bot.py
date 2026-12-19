"""
Unit tests for the TruthLens Telegram Bot module.

Runs cleanly offline using unittest mocks (no live Telegram token, LLM quota,
or external Neo4j connection required).

Run from backend/:
    python -m unittest tests.test_telegram_bot -v
"""

from __future__ import annotations

import os
import sys
import unittest
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from telegram_bot import BOT_NAME, formatters as fmt, handlers, runner, service as svc
from telegram_bot.client import split_html_chunks
from telegram_bot.state import clear_all_sessions, get_session


def _all_callback_datas(keyboard: dict) -> list[str]:
    out: list[str] = []
    for row in keyboard.get("inline_keyboard", []):
        for btn in row:
            if "callback_data" in btn:
                out.append(btn["callback_data"])
    return out


SAMPLE_DETAIL = {
    "data_available": True,
    "brief": {
        "id": "clm-1234567890",
        "claim": "Vaccines contain tracking <chips> & microcontrollers",
        "original_text": "BREAKING <script>alert(1)</script> vaccines have chips!",
        "domain": "public_health",
        "severity": 9,
        "severity_band": "critical",
        "confidence": 0.92,
        "source": "Snopes / RSS",
        "language": "en",
        "review_status": "pending",
    },
    "detector": {
        "is_misinformation": True,
        "severity": 9,
        "confidence": 0.92,
        "status": "review_required",
        "rationale": "Unsupported medical safety claim matching rubric anchor 9.",
        "harm": "Vaccine hesitancy",
        "techniques": ["false urgency", "conspiracy framing"],
        "keywords": ["tracking chips", "microcontrollers"],
    },
    "origin": {
        "status": "traced",
        "source": "Example Social",
        "confidence": 0.85,
        "first_seen": "2026-12-08T10:00:00Z",
        "outlet_count": 2,
        "summary": "First observed on Example Social before echoing onto X.",
        "timeline": [
            {
                "outlet": "Example Social",
                "platform": "telegram",
                "published_at": "2026-12-08T10:00:00Z",
                "url": "https://example.org/post/1",
            }
        ],
        "aliases": ["Vaccines secretly hold microchips"],
    },
    "spread": {
        "status": "predicted",
        "risk_score": 0.84,
        "r0": 3.4,
        "current_reach": 25000,
        "projected_6h_uncontained": 140000,
        "projected_6h_contained": 45000,
        "reduction_pct": 67.9,
        "velocity_outlets_per_day": 4.2,
        "drivers": ["Detector severity: 9/10 -> +0.270 of 0.840 risk"],
    },
    "narrative": {
        "status": "drafted",
        "confidence": 0.8,
        "text": "Medical vaccines contain no electronic microchips or tracking hardware.",
        "evidence_count": 1,
        "evidence": [
            {
                "publisher": "WHO",
                "source_type": "seed",
                "url": "https://www.who.int/factcheck",
                "excerpt": "WHO confirms vaccine vials contain antigens and stabilizers only.",
            }
        ],
    },
    "methodology": {
        "langgraph_stages_executed": ["Claim Detector", "Origin Tracer", "Spread Predictor", "Narrative Drafter"],
        "audit_actions_recorded": ["claim_detected", "origin_traced"],
        "audit_trail": [
            {"timestamp": "2026-12-08T10:00:05Z", "action": "claim_detected", "details": "severity 9/10"}
        ],
        "audit_chain_integrity": {"status": "intact", "events_chained": 2, "tip_hash": "abcdef1234567890"},
    },
}


class FakeTelegramClient:
    def __init__(self):
        self.configured = True
        self.token = "test-token"
        self.sent: list[dict] = []
        self.edited: list[dict] = []
        self.callbacks: list[dict] = []
        self.docs: list[dict] = []
        self.actions: list[str] = []
        self.voice_bytes: bytes | None = b"OggS-fake"

    def send_chat_action(self, chat_id, action="typing"):
        self.actions.append(action)

    def send_message(self, chat_id, text, *, reply_markup=None, parse_mode="HTML", **kwargs):
        self.sent.append({"chat_id": chat_id, "text": text, "reply_markup": reply_markup, "parse_mode": parse_mode})
        return {"ok": True, "result": {"message_id": 100 + len(self.sent)}}

    def edit_message_text(self, chat_id, message_id, text, *, reply_markup=None, parse_mode="HTML", **kwargs):
        self.edited.append({"chat_id": chat_id, "message_id": message_id, "text": text, "reply_markup": reply_markup})
        return {"ok": True}

    def answer_callback_query(self, callback_query_id, text="", show_alert=False):
        self.callbacks.append({"id": callback_query_id, "text": text, "show_alert": show_alert})
        return {"ok": True}

    def send_document(self, chat_id, filename, content, *, caption="", mime_type="text/plain"):
        self.docs.append({"chat_id": chat_id, "filename": filename, "content": content, "caption": caption, "mime_type": mime_type})
        return {"ok": True}

    def download_file(self, file_id):
        return self.voice_bytes, "voice/test.ogg"


class TestFormattersAndLimits(unittest.TestCase):
    def test_bot_name_matches_website(self):
        self.assertEqual(BOT_NAME, "TruthLens")
        text, kb = fmt.format_welcome_menu("en", {"db_reachable": True, "metrics": {"total_claims": 3, "indexed_evidence_docs": 12}})
        self.assertIn("TruthLens", text)
        for cb in _all_callback_datas(kb):
            self.assertLessEqual(len(cb.encode("utf-8")), 64)

    def test_html_escaping_prevents_xss_and_callback_under_64_bytes(self):
        detail = dict(SAMPLE_DETAIL)
        detail["narrative"] = dict(SAMPLE_DETAIL["narrative"], text="Fact <script>bad()</script> & verified truth.")
        for fn in (
            fmt.format_claim_overview,
            fmt.format_claim_origin,
            fmt.format_claim_spread,
            fmt.format_claim_narrative,
            fmt.format_claim_audit,
        ):
            text, kb = fn(detail)
            self.assertNotIn("<script>", text)
            if fn in (fmt.format_claim_overview, fmt.format_claim_audit):
                self.assertIn("&lt;chips&gt;", text)
            for cb in _all_callback_datas(kb):
                self.assertLessEqual(len(cb.encode("utf-8")), 64, msg=f"callback too long: {cb}")

    def test_split_html_chunks_respects_max_len(self):
        long_text = "\n".join(f"Line {i}: verification record" for i in range(400))
        chunks = split_html_chunks(long_text, max_len=500)
        self.assertGreater(len(chunks), 3)
        self.assertTrue(all(len(c) <= 500 for c in chunks))

    def test_no_evidence_refusal_shown_honestly(self):
        no_ev = dict(SAMPLE_DETAIL)
        no_ev["narrative"] = {"status": "no_evidence", "confidence": 0.0, "text": "No supporting information found.", "evidence": []}
        text, _ = fmt.format_claim_narrative(no_ev)
        self.assertIn("No Grounded Evidence", text)
        self.assertIn("refused to generate", text)

    def test_all_new_picker_and_analytics_keyboards_under_64_bytes(self):
        views = [
            fmt.format_help_message(),
            fmt.format_claims_list([], page=0, per_page=5, total_filtered=0, total_all=0, active_filters={}, sort_by="recent"),
            fmt.format_claims_domain_picker("public_health"),
            fmt.format_claims_lang_picker("reg"),
            fmt.format_evidence_list([], total_count=0, by_type={}, page=0, per_page=5, source_filter="", domain_filter="other", search_query="who"),
            fmt.format_evidence_domain_picker("public_health"),
            fmt.format_language_picker("hi"),
            fmt.format_pull_menu({"state": "idle"}, {"auto_next": ["te", "hi"], "languages": []}),
            fmt.format_geo_analytics({"primary": {"region": "India", "sample_size": 0, "denominator": 0, "share_of_period_claims_pct": 0, "metrics": {}, "match_breakdown": {}, "top_claims": []}}),
            fmt.format_trends({"time_period": "7d", "total_in_window": 0, "trend_direction": "stable", "buckets": []}),
            fmt.format_comparison({"geographic_scope": "Global", "period_a": {"metrics": {"total_claims": 3, "flagged_high_critical": 1}}, "period_b": {"metrics": {"total_claims": 2, "flagged_high_critical": 1}}, "delta": {"total_claims_diff": 1, "total_claims_pct_change": 50.0, "high_critical_diff": 0}, "limitations": []}),
            fmt.format_methodology({"pipeline_architecture": ["1. Detect"], "evidence_store": {"total_documents": 10, "documents_cited_in_rebuttals": 2}}),
            fmt.format_about({"llm_pipeline": {"primary": {"provider": "groq", "model": "llama-3.3-70b"}, "fallback": {"configured": False}}}),
            fmt.format_sources_and_status({"ingestion_sources": [], "llm_pipeline": {"totals": {}}, "evidence_store": {"total_documents": 10, "live_evidence_sources": {}}}),
        ]
        for text, kb in views:
            self.assertTrue(text)
            for cb in _all_callback_datas(kb):
                self.assertLessEqual(len(cb.encode("utf-8")), 64, msg=f"callback too long: {cb}")


class TestTelegramHandlers(unittest.TestCase):
    def setUp(self):
        clear_all_sessions()
        handlers._SEEN_MSGS.clear()
        handlers._SEEN_MSGS_SET.clear()
        os.environ.pop("TELEGRAM_ALLOWED_CHAT_IDS", None)
        os.environ.pop("TELEGRAM_ADMIN_CHAT_IDS", None)
        self.client = FakeTelegramClient()

    def test_start_and_dashboard(self):
        with mock.patch.object(svc, "fetch_dashboard_overview", return_value={"db_reachable": True, "sample_size": 5, "total_stored_claims": 5, "metrics": {"flagged_high_critical": 2, "indexed_evidence_docs": 40, "review_breakdown": {"pending": 1, "approved": 2, "rejected": 0}, "severity_distribution": {"critical": 1, "high": 1, "medium": 2, "low": 1}, "counter_narratives_drafted": 4, "grounded_evidence_rate_pct": 80.0}, "top_claims": []}):
            handlers.handle_update(self.client, {"message": {"message_id": 1, "chat": {"id": 42}, "text": "/start"}})
            self.assertIn("TruthLens", self.client.sent[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "cb1", "data": "dash:7d", "message": {"message_id": 101, "chat": {"id": 42}}}})
            self.assertIn("Last 7 Days", self.client.edited[-1]["text"])
            self.assertIn("40", self.client.edited[-1]["text"])

    def test_claim_investigation_and_dropped_honesty(self):
        with mock.patch.object(
            svc,
            "investigate_text_or_url",
            return_value={"ok": True, "dropped": True, "claim_tested": "City budget approved.", "severity": 1, "confidence": 0.9, "drop_reason": "Routine news"},
        ):
            handlers.handle_update(self.client, {"message": {"message_id": 2, "chat": {"id": 42}, "text": "/check City council approves budget"}})
            self.assertIn("Dropped at Claim Detector", self.client.sent[-1]["text"])

        with mock.patch.object(
            svc,
            "investigate_text_or_url",
            return_value={"ok": True, "dropped": False, "claim_id": "clm-1234567890", "detail": SAMPLE_DETAIL},
        ):
            handlers.handle_update(
                self.client,
                {
                    "message": {
                        "message_id": 3,
                        "chat": {"id": 42},
                        "forward_origin": {"chat": {"username": "samplechannel", "title": "Sample"}},
                        "text": "Forwarded claim: vaccines contain tracking chips!",
                    }
                },
            )
            self.assertIn("clm-1234567890", self.client.sent[-1]["text"])
            self.assertEqual(get_session(42).last_claim_id, "clm-1234567890")

    def test_claim_tabs_and_dossier_download(self):
        with mock.patch.object(svc, "get_claim_detail", return_value=SAMPLE_DETAIL):
            for act in ("orig", "spr", "ev", "aud"):
                handlers.handle_update(
                    self.client,
                    {"callback_query": {"id": f"cb-{act}", "data": f"clm:{act}:clm-1234567890", "message": {"message_id": 200, "chat": {"id": 42}}}},
                )
            self.assertIn("Sightings Timeline", self.client.edited[0]["text"])
            self.assertIn("Propagation Risk Score", self.client.edited[1]["text"])
            self.assertIn("WHO", self.client.edited[2]["text"])
            self.assertIn("SHA-256 Chain Intact", self.client.edited[3]["text"])

            handlers.handle_update(
                self.client,
                {"callback_query": {"id": "cb-rep", "data": "clm:rep:clm-1234567890", "message": {"message_id": 200, "chat": {"id": 42}}}},
            )
            self.assertEqual(self.client.docs[0]["filename"], "truthlens-clm-1234567890.txt")
            self.assertIn("COUNTER-NARRATIVE", self.client.docs[0]["content"])

    def test_admin_restriction_and_pull_live(self):
        os.environ["TELEGRAM_ADMIN_CHAT_IDS"] = "999"
        handlers.handle_update(
            self.client,
            {"callback_query": {"id": "cb-rev", "data": "rev:app:clm-1234567890", "message": {"message_id": 200, "chat": {"id": 42}}}},
        )
        self.assertTrue(self.client.callbacks[-1]["show_alert"])
        self.assertIn("Admin permission", self.client.callbacks[-1]["text"])

        with mock.patch.object(svc, "review_claim_decision", return_value={"ok": True, "claim_id": "clm-1234567890", "status": "approved"}), \
             mock.patch.object(svc, "get_claim_detail", return_value=SAMPLE_DETAIL):
            handlers.handle_update(
                self.client,
                {"callback_query": {"id": "cb-rev-ok", "data": "rev:app:clm-1234567890", "message": {"message_id": 200, "chat": {"id": 999}}}},
            )
            self.assertIn("Saved: approved", self.client.callbacks[-1]["text"])

    def test_multilingual_lang_selection_and_voice_fallback(self):
        handlers.handle_update(
            self.client,
            {"callback_query": {"id": "cb-lang", "data": "lang:set:te", "message": {"message_id": 15, "chat": {"id": 42}}}},
        )
        self.assertEqual(get_session(42).lang, "te")

        with mock.patch.object(svc, "transcribe_telegram_voice", return_value=("", "Voice note transcription requires GEMINI_API_KEY in backend/.env.")):
            handlers.handle_update(
                self.client,
                {"message": {"message_id": 9, "chat": {"id": 42}, "voice": {"file_id": "f1", "mime_type": "audio/ogg"}}},
            )
            self.assertIn("GEMINI_API_KEY", self.client.sent[-1]["text"])

    def test_fastapi_status_and_webhook_secret_enforcement(self):
        app = FastAPI()
        app.include_router(runner.telegram_router)
        tc = TestClient(app)

        os.environ["TELEGRAM_BOT_TOKEN"] = "123:test-secret"
        os.environ["TELEGRAM_WEBHOOK_SECRET"] = "my-secret"

        r_status = tc.get("/api/telegram/status")
        self.assertEqual(r_status.status_code, 200)
        self.assertEqual(r_status.json()["bot_name"], "TruthLens")
        self.assertTrue(r_status.json()["configured"])

        r_forbidden = tc.post("/api/telegram/webhook", json={"update_id": 1})
        self.assertEqual(r_forbidden.status_code, 403)

        with mock.patch("telegram_bot.runner.handle_update") as mocked_dispatch:
            r_ok = tc.post(
                "/api/telegram/webhook",
                json={"update_id": 2, "message": {"chat": {"id": 1}, "text": "/status"}},
                headers={"x-telegram-bot-api-secret-token": "my-secret"},
            )
            self.assertEqual(r_ok.status_code, 200)
            self.assertTrue(r_ok.json()["ok"])
            mocked_dispatch.assert_called_once()

    def test_help_detect_and_compare_commands(self):
        handlers.handle_update(self.client, {"message": {"message_id": 10, "chat": {"id": 42}, "text": "/help"}})
        self.assertIn("@TruthLBot", self.client.sent[-1]["text"])
        self.assertIn("/detect", self.client.sent[-1]["text"])

        with mock.patch.object(
            svc,
            "quick_detect_only",
            return_value={
                "ok": True,
                "claim": "Boiling neem cures radiation",
                "confidence": 0.91,
                "is_misinformation": True,
                "severity": 8,
                "status": "review_required",
                "category": "public_health",
                "rationale": "Unsupported medical claim",
                "harm": "Delayed treatment",
                "techniques": ["pseudoscience"],
                "keywords": ["neem", "radiation"],
            },
        ) as mocked_det:
            handlers.handle_update(self.client, {"message": {"message_id": 11, "chat": {"id": 42}, "text": "/detect"}})
            self.assertEqual(get_session(42).awaiting, "detect")
            handlers.handle_update(self.client, {"message": {"message_id": 12, "chat": {"id": 42}, "text": "Boiling neem cures radiation"}})
            mocked_det.assert_called_once()
            self.assertIn("Quick Claim Detector", self.client.sent[-1]["text"])
            self.assertIn("8/10", self.client.sent[-1]["text"])

        comp_payload = {
            "geographic_scope": "Global",
            "period_a": {"metrics": {"total_claims": 7, "flagged_high_critical": 4}},
            "period_b": {"metrics": {"total_claims": 5, "flagged_high_critical": 2}},
            "delta": {"total_claims_diff": 2, "total_claims_pct_change": 40.0, "high_critical_diff": 2},
            "limitations": [],
        }
        with mock.patch.object(svc, "fetch_period_comparison", return_value=comp_payload) as mocked_cmp:
            handlers.handle_update(self.client, {"message": {"message_id": 13, "chat": {"id": 42}, "text": "/compare"}})
            mocked_cmp.assert_called_with("7d", "previous_7d")
            self.assertIn("Period Comparison", self.client.sent[-1]["text"])
            handlers.handle_update(
                self.client,
                {"callback_query": {"id": "cb-cmp", "data": "comp:7d", "message": {"message_id": 13, "chat": {"id": 42}}}},
            )
            self.assertIn("+40.0%", self.client.edited[-1]["text"])

    def test_live_claims_topic_lang_sort_and_clear(self):
        with mock.patch.object(svc, "list_filtered_claims", return_value={"claims": [], "total_all": 3, "error": ""}) as mocked_list:
            handlers.handle_update(self.client, {"callback_query": {"id": "c1", "data": "claims:dommenu", "message": {"message_id": 20, "chat": {"id": 42}}}})
            self.assertIn("Filter Live Claims by Subject", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "c2", "data": "claims:dom:public_health", "message": {"message_id": 20, "chat": {"id": 42}}}})
            self.assertEqual(get_session(42).domain, "public_health")

            handlers.handle_update(self.client, {"callback_query": {"id": "c3", "data": "claims:langmenu", "message": {"message_id": 20, "chat": {"id": 42}}}})
            self.assertIn("Post Language", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "c4", "data": "claims:lang:reg", "message": {"message_id": 20, "chat": {"id": 42}}}})
            handlers.handle_update(self.client, {"callback_query": {"id": "c5", "data": "claims:sort:severity", "message": {"message_id": 20, "chat": {"id": 42}}}})
            self.assertEqual(mocked_list.call_args.kwargs["domain"], "public_health")
            self.assertEqual(mocked_list.call_args.kwargs["language"], "reg")
            self.assertEqual(mocked_list.call_args.kwargs["sort_by"], "severity")

            handlers.handle_update(self.client, {"callback_query": {"id": "c6", "data": "claims:clear", "message": {"message_id": 20, "chat": {"id": 42}}}})
            self.assertEqual(get_session(42).domain, "")
            self.assertEqual(get_session(42).sort_by, "recent")

    def test_inline_narrative_edit_and_admin_guard(self):
        os.environ["TELEGRAM_ADMIN_CHAT_IDS"] = "999"
        handlers.handle_update(
            self.client,
            {"callback_query": {"id": "ed-deny", "data": "clm:edit:clm-1234567890", "message": {"message_id": 30, "chat": {"id": 42}}}},
        )
        self.assertTrue(self.client.callbacks[-1]["show_alert"])
        self.assertIn("Admin permission", self.client.callbacks[-1]["text"])

        with mock.patch.object(svc, "get_claim_detail", return_value=SAMPLE_DETAIL), \
             mock.patch.object(svc, "edit_claim_narrative", return_value={"ok": True, "claim_id": "clm-1234567890"}) as mocked_edit:
            handlers.handle_update(
                self.client,
                {"callback_query": {"id": "ed-ok", "data": "clm:edit:clm-1234567890", "message": {"message_id": 30, "chat": {"id": 999}}}},
            )
            self.assertEqual(get_session(999).awaiting, "edit_narrative")
            self.assertEqual(get_session(999).editing_claim_id, "clm-1234567890")

            handlers.handle_update(
                self.client,
                {"message": {"message_id": 31, "chat": {"id": 999}, "text": "Edited rebuttal citing WHO and peer-reviewed trials."}},
            )
            mocked_edit.assert_called_once_with("clm-1234567890", "Edited rebuttal citing WHO and peer-reviewed trials.")
            self.assertEqual(get_session(999).editing_claim_id, "")
            self.assertIn("Counter Narrative", self.client.sent[-1]["text"])

    def test_evidence_search_domain_clear_and_refresh_status(self):
        with mock.patch.object(svc, "fetch_evidence_store", return_value={"count": 12, "documents": [], "by_type": {"live": 4, "user": 1, "seed": 7}}) as mocked_ev, \
             mock.patch.object(svc, "evidence_refresh_status", return_value={"state": "running", "total": 10, "done": 4, "drafted": 3, "failed": 1}):
            handlers.handle_update(self.client, {"callback_query": {"id": "e1", "data": "ev:dommenu", "message": {"message_id": 40, "chat": {"id": 42}}}})
            self.assertIn("Filter Evidence Corpus", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "e2", "data": "ev:dom:public_health", "message": {"message_id": 40, "chat": {"id": 42}}}})
            self.assertEqual(mocked_ev.call_args.kwargs["domain_filter"], "public_health")

            handlers.handle_update(self.client, {"callback_query": {"id": "e3", "data": "ev:search", "message": {"message_id": 40, "chat": {"id": 42}}}})
            self.assertEqual(get_session(42).awaiting, "ev_search")
            handlers.handle_update(self.client, {"message": {"message_id": 41, "chat": {"id": 42}, "text": "who vaccine"}})
            self.assertEqual(mocked_ev.call_args.kwargs["search_query"], "who vaccine")

            handlers.handle_update(self.client, {"callback_query": {"id": "e4", "data": "ev:refst", "message": {"message_id": 40, "chat": {"id": 42}}}})
            self.assertTrue(self.client.callbacks[-1]["show_alert"])
            self.assertIn("4/10 checked", self.client.callbacks[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "e5", "data": "ev:clear", "message": {"message_id": 40, "chat": {"id": 42}}}})
            self.assertEqual(get_session(42).ev_domain, "")
            self.assertEqual(get_session(42).ev_search, "")

    def test_media_upload_verification_and_ai_authenticity(self):
        out = {
            "ok": True,
            "dropped": False,
            "verdict": "review_required",
            "claim_id": "clm-1234567890",
            "extraction": {
                "input_kind": "image",
                "filename": "viral.jpg",
                "extraction_method": "gemini_multimodal",
                "authenticity_status": "ai_generated_or_manipulated",
                "ai_indicators": ["warped text", "inconsistent shadows"],
                "visual_and_audio_summary": "Screenshot showing fake medical alert.",
                "extracted_text": "Drink bleach to cure flu",
            },
            "detail": SAMPLE_DETAIL,
        }
        with mock.patch.object(svc, "verify_uploaded_media", return_value=out) as mocked_media:
            handlers.handle_update(
                self.client,
                {
                    "message": {
                        "message_id": 50,
                        "chat": {"id": 42},
                        "photo": [{"file_id": "small"}, {"file_id": "large"}],
                        "caption": "Is this real?",
                    }
                },
            )
            mocked_media.assert_called_once()
            sent = self.client.sent[-1]["text"]
            self.assertIn("NO — False", sent)
            self.assertIn("AI-Generated or Manipulated", sent)
            self.assertIn("warped text", sent)
            self.assertIn("clm-1234567890", sent)
            self.assertNotIn("Extracted Text (snippet)", sent)
            for cb in _all_callback_datas(self.client.sent[-1]["reply_markup"]):
                self.assertLessEqual(len(cb.encode("utf-8")), 64)

        # Crisp YES verdict for factual/benign image clipping
        benign = {
            "ok": True,
            "dropped": True,
            "verdict": "verified_factual_or_benign",
            "claim_tested": "Aditya University hosted HackWithAditya 2026.",
            "severity": 1,
            "confidence": 0.1,
            "extraction": {
                "input_kind": "image",
                "authenticity_status": "authentic",
                "ai_indicators": [],
                "visual_and_audio_summary": "Newspaper clipping.",
            },
        }
        with mock.patch.object(svc, "verify_uploaded_media", return_value=benign):
            handlers.handle_update(
                self.client,
                {"message": {"message_id": 51, "chat": {"id": 42}, "photo": [{"file_id": "img2"}]}},
            )
            sent_yes = self.client.sent[-1]["text"]
            self.assertIn("YES — Likely True", sent_yes)
            self.assertIn("Aditya University", sent_yes)
            self.assertNotIn("photo_51", sent_yes)
            self.assertNotIn("Extracted Text", sent_yes)

    def test_live_investigation_tabs_toggle_and_story_chat(self):
        sess_obj = {
            "session_id": "inv-1234567890",
            "claim_id": "clm-1234567890",
            "headline": "Breaking report on Pune water <alert>",
            "status": "monitoring",
            "monitoring_enabled": True,
            "formal_status": {"completed": False},
            "evidence_buckets": {
                "officially_confirmed": [{"publisher": "PIB", "headline": "Official clarification issued"}],
                "supporting": [],
                "contradicting": [{"publisher": "Factly", "headline": "Old photo recycled"}],
                "unverified_social": [],
                "missing_information": ["Awaiting municipal statement"],
            },
            "findings": [
                {"publisher": "PIB", "headline": "Official clarification", "verification_classification": "official", "url": "https://pib.gov.in/1"}
            ],
            "timeline": [{"created_at": "2026-12-18T05:00:00Z", "title": "Investigation started", "detail": "Initial query"}],
        }
        with mock.patch.object(svc, "start_or_get_live_investigation", return_value={"ok": True, "session": sess_obj}), \
             mock.patch.object(svc, "get_live_session", return_value={"ok": True, "session": sess_obj}), \
             mock.patch.object(svc, "toggle_live_monitoring", return_value={"ok": True, "session": {**sess_obj, "monitoring_enabled": False}}), \
             mock.patch.object(svc, "ask_live_investigation_chat", return_value={"ok": True, "message": {"content": "PIB clarified the report.", "citations": [{"label": "PIB", "url": "https://pib.gov.in/1"}]}}):
            handlers.handle_update(self.client, {"message": {"message_id": 60, "chat": {"id": 42}, "text": "/live clm-1234567890"}})
            self.assertIn("Live Investigation", self.client.sent[-1]["text"])
            self.assertIn("&lt;alert&gt;", self.client.sent[-1]["text"])
            for cb in _all_callback_datas(self.client.sent[-1]["reply_markup"]):
                self.assertLessEqual(len(cb.encode("utf-8")), 64)

            handlers.handle_update(self.client, {"callback_query": {"id": "li1", "data": "li:src:inv-1234567890", "message": {"message_id": 60, "chat": {"id": 42}}}})
            self.assertIn("Retrieved Live Sources", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "li2", "data": "li:tl:inv-1234567890", "message": {"message_id": 60, "chat": {"id": 42}}}})
            self.assertIn("Investigation started", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "li3", "data": "li:tog:inv-1234567890", "message": {"message_id": 60, "chat": {"id": 42}}}})
            self.assertIn("PAUSED", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "li4", "data": "li:ask:inv-1234567890", "message": {"message_id": 60, "chat": {"id": 42}}}})
            self.assertEqual(get_session(42).awaiting, "live_chat")
            handlers.handle_update(self.client, {"message": {"message_id": 61, "chat": {"id": 42}, "text": "Is this confirmed officially?"}})
            self.assertIn("PIB clarified", self.client.sent[-1]["text"])

    def test_review_queue_open_voting_evidence_and_admin_verdict(self):
        nid = "unw_0123456789abcdef"
        item = {
            "id": nid,
            "headline": "Viral dam gate rumour near Pune",
            "topic": "Emergency",
            "source": "Local Wire",
            "url": "https://example.org/dam",
            "status": "unclaimed",
            "vote_counts": {"claim": 1, "authentic": 0, "needs_review": 0, "total": 1},
            "viewer_vote": "claim",
            "evidence_count": 0,
            "evidences": [],
        }
        draft = {
            "news_id": nid,
            "verdict": "marked_claim",
            "selected_evidence_ids": [],
            "report_title": "Verified Hoax: Dam Gate Rumour",
            "report_summary": "Official dept denied dam failure.",
            "report_body": "Full consolidated report body.",
        }
        with mock.patch.object(svc, "list_queue_items", return_value={"items": [item], "counts": {"all": 1, "unclaimed": 1, "marked_claim": 0, "marked_authentic": 0}, "error": ""}), \
             mock.patch.object(svc, "list_filtered_claims", return_value={"claims": [], "total_all": 0, "error": ""}), \
             mock.patch.object(svc, "get_queue_item", return_value={"ok": True, "item": item}), \
             mock.patch.object(svc, "vote_queue_item", return_value={"ok": True, "item": item}) as mocked_vote, \
             mock.patch.object(svc, "add_queue_evidence", return_value={"ok": True, "item": {**item, "evidence_count": 1}}) as mocked_ev, \
             mock.patch.object(svc, "draft_queue_report", return_value={"ok": True, "draft": draft}), \
             mock.patch.object(svc, "finalize_queue_item", return_value={"ok": True, "item": {**item, "status": "marked_claim"}}), \
             mock.patch.object(svc, "fetch_admin_overview", return_value={"db_ok": True, "pipeline_pending": 2, "pipeline_total": 5, "queue_unclaimed": 1, "queue_total": 1, "users_total": 3, "roles_total": 2, "journalists_pending": 1}):
            # Public Telegram user accesses hub, list, votes, and attaches evidence with NO login
            handlers.handle_update(self.client, {"message": {"message_id": 70, "chat": {"id": 42}, "from": {"first_name": "Asha"}, "text": "/queue"}})
            self.assertIn("Human Review Hub", self.client.sent[-1]["text"])
            self.assertIn("no website login required", self.client.sent[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "rq1", "data": "rq:list:0", "message": {"message_id": 70, "chat": {"id": 42}}}})
            self.assertIn("Viral dam gate rumour", self.client.edited[-1]["text"])

            handlers.handle_update(self.client, {"callback_query": {"id": "rq2", "data": f"rq:vc:{nid}", "from": {"first_name": "Asha"}, "message": {"message_id": 70, "chat": {"id": 42}}}})
            mocked_vote.assert_called_once_with(nid, "42", "Asha", "claim")

            handlers.handle_update(self.client, {"callback_query": {"id": "rq3", "data": f"rq:ev:{nid}", "message": {"message_id": 70, "chat": {"id": 42}}}})
            self.assertIn("Choose Evidence Stance", self.client.edited[-1]["text"])
            handlers.handle_update(self.client, {"callback_query": {"id": "rq4", "data": f"rq:st:sc:{nid}", "message": {"message_id": 70, "chat": {"id": 42}}}})
            self.assertEqual(get_session(42).queue_ev_stance, "supports_claim")
            handlers.handle_update(self.client, {"message": {"message_id": 71, "chat": {"id": 42}, "from": {"first_name": "Asha"}, "text": "Irrigation dept confirmed gates intact https://pib.gov.in/demo"}})
            mocked_ev.assert_called_once()

            # Admin Hub + Draft + Publish verdict
            handlers.handle_update(self.client, {"message": {"message_id": 72, "chat": {"id": 42}, "text": "/admin"}})
            self.assertIn("Admin Hub", self.client.sent[-1]["text"])
            handlers.handle_update(self.client, {"callback_query": {"id": "ad1", "data": f"adm:dc:{nid}", "message": {"message_id": 72, "chat": {"id": 42}}}})
            self.assertIn("Admin Verdict Draft", self.client.edited[-1]["text"])
            handlers.handle_update(self.client, {"callback_query": {"id": "ad2", "data": f"adm:pub:{nid}", "from": {"first_name": "Admin"}, "message": {"message_id": 72, "chat": {"id": 42}}}})
            self.assertIn("CLAIM", self.client.edited[-1]["text"])

    def test_narrative_variants_pdf_report_and_evidence_lang_used(self):
        with mock.patch.object(svc, "get_claim_detail", return_value=SAMPLE_DETAIL), \
             mock.patch.object(svc, "fetch_evidence_store", return_value={"count": 5, "documents": [], "by_type": {"live": 2, "seed": 3}}) as mocked_ev:
            for mode, marker in (("social", "Social Reply"), ("sandwich", "Truth Sandwich"), ("advisory", "Press / Moderation Advisory")):
                handlers.handle_update(
                    self.client,
                    {"callback_query": {"id": f"nm-{mode}", "data": f"nm:{mode}:clm-1234567890", "message": {"message_id": 80, "chat": {"id": 42}}}},
                )
                self.assertIn(marker, self.client.edited[-1]["text"])
                for cb in _all_callback_datas(self.client.edited[-1]["reply_markup"]):
                    self.assertLessEqual(len(cb.encode("utf-8")), 64)

            # Real pure-Python A4 PDF generation
            handlers.handle_update(self.client, {"message": {"message_id": 81, "chat": {"id": 42}, "text": "/pdf clm-1234567890"}})
            self.assertEqual(self.client.docs[-1]["filename"], "TruthLens-Report-clm-1234567890.pdf")
            self.assertEqual(self.client.docs[-1]["mime_type"], "application/pdf")
            self.assertTrue(self.client.docs[-1]["content"].startswith(b"%PDF-1.4"))
            self.assertIn(b"%%EOF", self.client.docs[-1]["content"])

            # Evidence language picker & cited-only toggle
            handlers.handle_update(self.client, {"callback_query": {"id": "evl1", "data": "ev:langmenu", "message": {"message_id": 82, "chat": {"id": 42}}}})
            self.assertIn("Filter Evidence Corpus by Language", self.client.edited[-1]["text"])
            handlers.handle_update(self.client, {"callback_query": {"id": "evl2", "data": "ev:lang:hi", "message": {"message_id": 82, "chat": {"id": 42}}}})
            self.assertEqual(mocked_ev.call_args.kwargs["language_filter"], "hi")
            handlers.handle_update(self.client, {"callback_query": {"id": "evl3", "data": "ev:used", "message": {"message_id": 82, "chat": {"id": 42}}}})
            self.assertTrue(mocked_ev.call_args.kwargs["only_used"])

    def test_explicit_review_publish_and_pullreport_commands(self):
        os.environ["TELEGRAM_ADMIN_CHAT_IDS"] = "999"
        with mock.patch.object(svc, "review_claim_decision", return_value={"ok": True, "claim_id": "clm-1234567890", "status": "approved"}), \
             mock.patch.object(svc, "get_claim_detail", return_value=SAMPLE_DETAIL), \
             mock.patch.object(svc, "publish_claim_correction", return_value={"ok": True, "claim_id": "clm-1234567890", "channel": "telegram_internal_register"}), \
             mock.patch.object(svc, "pull_diagnostics_report", return_value={"snapshot": {"state": "done", "elapsed_s": 12, "timing": {"posts": 4, "avg_post_s": 3.0}, "drop_reasons": {}}, "drops": []}):
            handlers.handle_update(self.client, {"message": {"message_id": 90, "chat": {"id": 42}, "text": "/approve clm-1234567890"}})
            self.assertIn("Admin permission", self.client.sent[-1]["text"])
            handlers.handle_update(self.client, {"message": {"message_id": 91, "chat": {"id": 999}, "text": "/approve clm-1234567890"}})
            self.assertIn("approved", self.client.sent[-2]["text"])
            handlers.handle_update(self.client, {"message": {"message_id": 92, "chat": {"id": 999}, "text": "/publish clm-1234567890"}})
            self.assertIn("no external transmission", self.client.sent[-1]["text"])
            handlers.handle_update(self.client, {"message": {"message_id": 93, "chat": {"id": 42}, "text": "/pullreport"}})
            self.assertIn("Latest Pull Diagnostics Report", self.client.sent[-1]["text"])

    def test_duplicate_message_and_update_dedup(self):
        self.assertTrue(runner._mark_update_seen(999001))
        self.assertFalse(runner._mark_update_seen(999001))
        with mock.patch.object(svc, "fetch_dashboard_overview", return_value={"db_reachable": True, "metrics": {}}):
            msg = {"message": {"message_id": 777, "chat": {"id": 42}, "text": "/start"}}
            handlers.handle_update(self.client, msg)
            handlers.handle_update(self.client, msg)
            self.assertEqual(len(self.client.sent), 1)


if __name__ == "__main__":
    unittest.main()
