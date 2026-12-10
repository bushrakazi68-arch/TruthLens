"""
Offline unit & API tests for TruthLens Voice Intelligence adapters and routes.

Run from backend/:
    python -m unittest tests.test_voice_analytics -v
"""

import json
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from fastapi.testclient import TestClient

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from voice import analytics_adapter as aa  # noqa: E402
from voice import analytics_tool_registry as reg  # noqa: E402
import translate as tr_mod  # noqa: E402
import main  # noqa: E402


def _now_iso(days_ago: float = 0.0) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()


SAMPLE_CLAIMS = [
    {
        "id": "clm-maha-1",
        "claim": "Fake flood alert issued in Mumbai",
        "original_text": "मुंबईत पुराचा खोटा अलर्ट व्हायरल होत आहे",
        "category": "emergency_disaster",
        "language": "mr",
        "platform": "rss",
        "post_source": "TV9 Marathi",
        "source": "TV9 Marathi",
        "severity": 9,
        "detection_confidence": 0.91,
        "is_misinformation": True,
        "detection_status": "review_required",
        "detection_rationale": "Fabricated civic emergency alert.",
        "origin_status": "traced",
        "origin_confidence": 0.8,
        "origin_outlet_count": 2,
        "origin_timeline": json.dumps([
            {"outlet": "TV9 Marathi", "platform": "rss", "timestamp": _now_iso(1.0)}
        ]),
        "spread_status": "predicted",
        "risk_score": 0.82,
        "spread_r0": 3.4,
        "spread_current_reach": 12000,
        "spread_proj_uncontained": 40800,
        "spread_proj_contained": 13800,
        "spread_reduction_pct": 66.2,
        "spread_velocity": 2.0,
        "spread_drivers": json.dumps(["Detector severity: 9/10"]),
        "narrative": "BMC confirmed no flood red alert was issued.",
        "narrative_status": "drafted",
        "rag_sources": json.dumps(["BMC official advisory states no alert."]),
        "rag_source_meta": json.dumps([{"publisher": "FactCrescendo Marathi", "published": "2026-12-09"}]),
        "review_status": "approved",
        "updated_at": _now_iso(0.5),
        "audit_trail": [
            {"action": "claim_detected", "details": "sev 9", "timestamp": _now_iso(0.502)},
            {"action": "review_approved", "details": "approved", "timestamp": _now_iso(0.5)},
        ],
    },
    {
        "id": "clm-us-1",
        "claim": "5G towers in New York cause illness",
        "original_text": "5G towers in New York cause illness",
        "category": "science_tech",
        "language": "en",
        "platform": "news",
        "post_source": "Snopes",
        "source": "Snopes",
        "severity": 6,
        "detection_confidence": 0.75,
        "is_misinformation": True,
        "detection_status": "pending",
        "review_status": None,
        "updated_at": _now_iso(2.0),
        "audit_trail": [
            {"action": "claim_detected", "details": "sev 6", "timestamp": _now_iso(2.0)},
        ],
    },
    {
        "id": "clm-old-india",
        "claim": "Old RBI currency rumour in Delhi",
        "original_text": "दिल्ली में RBI के नए नोट पर अफवाह",
        "category": "financial_panic",
        "language": "hi",
        "platform": "rss",
        "post_source": "BOOM Hindi",
        "source": "BOOM Hindi",
        "severity": 5,
        "detection_confidence": 0.70,
        "is_misinformation": True,
        "detection_status": "pending",
        "review_status": "rejected",
        "updated_at": _now_iso(10.0),
        "audit_trail": [],
    },
]


class TestVoiceAnalyticsAdapter(unittest.TestCase):
    def setUp(self):
        aa.invalidate_analytics_cache()
        self.p_claims = mock.patch.object(aa, "list_claims", return_value=SAMPLE_CLAIMS)
        self.p_docs = mock.patch.object(aa, "count_documents", return_value=42)
        self.p_chain = mock.patch.object(
            aa, "verify_claim_chain", return_value={"valid": True, "checked_events": 2}
        )
        self.p_claims.start()
        self.p_docs.start()
        self.p_chain.start()

    def tearDown(self):
        self.p_claims.stop()
        self.p_docs.stop()
        self.p_chain.stop()

    def test_current_analytics_kpis_match_backend_truth(self):
        out = aa.get_current_analytics(time_period="all", scope="global")
        self.assertTrue(out["data_available"])
        m = out["metrics"]
        self.assertEqual(m["total_claims"], 3)
        self.assertEqual(m["flagged_high_critical"], 2)  # sev 9 & sev 6
        self.assertEqual(m["corrections_published"], 1)
        self.assertEqual(m["rejected_count"], 1)
        self.assertEqual(m["under_review"], 1)
        self.assertEqual(m["containment_success_rate_pct"], 50.0)
        self.assertEqual(m["indexed_fact_check_count"], 42)
        self.assertIsNotNone(out["data_freshness"]["newest_record_at"])

    def test_geographic_india_and_state_honesty(self):
        india = aa.get_geographic_analytics(region="india", time_period="all")
        self.assertTrue(india["primary"]["data_available"])
        self.assertEqual(india["primary"]["sample_size"], 2)

        # Karnataka has 0 records -> must report data_available=False, never fabricate or borrow India count
        comp = aa.get_geographic_analytics(region="maharashtra", compare_with="karnataka", time_period="all")
        self.assertTrue(comp["primary"]["data_available"])
        self.assertEqual(comp["primary"]["sample_size"], 1)
        self.assertFalse(comp["comparison"]["data_available"])
        self.assertEqual(comp["comparison"]["sample_size"], 0)
        self.assertFalse(comp["comparable"])

    def test_trend_and_period_comparison(self):
        trends = aa.get_trend_analysis(time_period="7d", scope="global")
        self.assertEqual(trends["total_in_window"], 2)
        self.assertEqual(len(trends["buckets"]), 7)

        cmp_res = aa.get_time_period_comparison(period_a="7d", period_b="previous_7d", scope="india")
        self.assertEqual(cmp_res["period_a"]["metrics"]["total_claims"], 1)
        self.assertEqual(cmp_res["period_b"]["metrics"]["total_claims"], 1)
        self.assertTrue(cmp_res["comparable"])

    def test_investigation_details_returns_real_stages_and_chain(self):
        det = aa.get_investigation_details("clm-maha-1")
        self.assertTrue(det["data_available"])
        self.assertEqual(det["detector"]["severity"], 9)
        self.assertTrue(det["methodology"]["audit_chain_integrity"]["valid"])
        self.assertIn("Origin Tracer (Neo4j provenance graph)", det["methodology"]["langgraph_stages_executed"])


class TestVoiceToolRegistryAndRoutes(unittest.TestCase):
    def test_unauthorized_tool_rejected(self):
        with self.assertRaises(ValueError):
            reg.execute_tool("drop_database", {})

        client = TestClient(main.app)
        r = client.post("/api/voice/tools/execute", json={"tool_name": "delete_all", "arguments": {}})
        self.assertEqual(r.status_code, 403)

    def test_fastapi_voice_routes_work(self):
        client = TestClient(main.app)
        with mock.patch.object(aa, "list_claims", return_value=SAMPLE_CLAIMS), \
             mock.patch.object(aa, "count_documents", return_value=10):
            r_tools = client.get("/api/voice/tools")
            self.assertEqual(r_tools.status_code, 200)
            self.assertIn("get_current_analytics", r_tools.json()["tools"])

            r_exec = client.post(
                "/api/voice/tools/execute",
                json={"tool_name": "get_geographic_analytics", "arguments": {"region": "india"}},
            )
            self.assertEqual(r_exec.status_code, 200)
            self.assertTrue(r_exec.json()["ok"])
            self.assertEqual(r_exec.json()["result"]["primary"]["sample_size"], 2)

    def test_batch_translation_english_passthrough_and_non_english_to_english(self):
        tr_mod._cache.clear()
        with mock.patch.object(
            tr_mod,
            "_run_batch_llm",
            return_value='["Pakistani army chief had a dispute in Russia"]',
        ) as m_llm:
            out = tr_mod.translate_batch(
                ["Already English headline", "పాక్ ఆర్మీ చీఫ్ రష్యాలో వాగ్వాదం"],
                "en",
            )
            self.assertEqual(out[0], "Already English headline")
            self.assertEqual(out[1], "Pakistani army chief had a dispute in Russia")
            self.assertEqual(m_llm.call_count, 1)


if __name__ == "__main__":
    unittest.main()
