"""
Tests for pull diagnostics: why a post was dropped, and where the time went.

Offline. Run from backend/:

    python -m unittest tests.test_diagnostics -v
"""

import os
import sys
import unittest
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

import llm  # noqa: E402
from agents import claim_detector  # noqa: E402
from pull_job import PullJob  # noqa: E402


def canned(misinfo, conf, sev):
    return (f"MISINFORMATION: {misinfo}\nCONFIDENCE: {conf}\nSEVERITY: {sev}\n"
            "CLAIM: x\nRATIONALE: because\nHARM: none\nTECHNIQUES: none\n"
            "KEYWORDS: none\nCATEGORY: other")


def detect(text):
    with mock.patch.object(claim_detector, "complete", return_value=text):
        return claim_detector.detect_claim("post")


class TestDropReason(unittest.TestCase):
    def test_TC210_neutral_news_is_dropped_as_not_misinformation(self):
        r = detect(canned("false", "0.9", "1"))
        self.assertEqual((r.status, r.drop_code), ("dropped", "not_misinformation"))
        self.assertIn("NOT misinformation", r.drop_reason)
        self.assertIn("severity 1/10", r.drop_reason)

    def test_TC211_a_doubtful_low_stakes_claim_is_dropped_as_low_confidence(self):
        r = detect(canned("true", "0.2", "3"))
        self.assertEqual((r.status, r.drop_code), ("dropped", "low_confidence_low_severity"))
        self.assertIn("0.20", r.drop_reason)

    def test_TC212_a_kept_claim_has_no_drop_reason(self):
        for text in (canned("true", "0.95", "9"), canned("true", "0.6", "5")):
            r = detect(text)
            self.assertNotEqual(r.status, "dropped")
            self.assertEqual((r.drop_code, r.drop_reason), ("", ""))


class TestGraphTiming(unittest.TestCase):
    def test_TC213_the_timing_wrapper_adds_the_node_time_and_keeps_earlier_nodes(self):
        from workflow.graph import _timed
        node = _timed("trace", lambda state: {"claim": "c"})
        out = node({"timings": {"detect": 1.5}})
        self.assertEqual(out["claim"], "c")
        self.assertEqual(set(out["timings"]), {"detect", "trace"})
        self.assertEqual(out["timings"]["detect"], 1.5)
        self.assertGreaterEqual(out["timings"]["trace"], 0.0)

    def test_TC214_the_wrapper_works_when_a_node_returns_nothing(self):
        from workflow.graph import _timed
        out = _timed("review", lambda state: None)({})
        self.assertEqual(list(out["timings"]), ["review"])

    def test_TC215_the_real_graph_reports_a_dropped_post_with_its_reason_and_writes_nothing(self):
        from workflow import graph
        det = claim_detector.DetectionResult(
            claim="x", confidence=0.9, is_misinformation=False, severity=1,
            status="dropped", rationale="plain news", drop_code="not_misinformation",
            drop_reason="model judged it NOT misinformation (severity 1/10, confidence 0.90)")
        with mock.patch.object(graph, "detect_claim", return_value=det), \
             mock.patch.object(graph, "create_audit_event") as audit:
            out = graph.misinformation_graph.invoke({"text": "t"})
        self.assertEqual(out["detection_status"], "dropped")
        self.assertEqual(out["detection_drop_code"], "not_misinformation")
        self.assertIn("detect", out["timings"])
        self.assertIn("NOT misinformation", out["detection_drop_reason"])
        # A dropped post costs no database round trips: nothing is stored for it.
        audit.assert_not_called()

    def test_TC224_a_dropped_post_touches_neither_the_claim_nor_the_audit_store(self):
        from workflow import graph
        det = claim_detector.DetectionResult(
            claim="x", confidence=0.9, is_misinformation=False, severity=1, status="dropped",
            drop_code="not_misinformation", drop_reason="r")
        with mock.patch.object(graph, "detect_claim", return_value=det),              mock.patch.object(graph, "create_audit_event") as audit,              mock.patch.object(graph, "create_claim_node") as node,              mock.patch.object(graph, "upsert_claim") as upsert,              mock.patch.object(graph, "resolve_claim") as resolve:
            graph.misinformation_graph.invoke({"text": "t"})
        for m in (audit, node, upsert, resolve):
            m.assert_not_called()

    def test_TC225_a_kept_post_is_still_audited(self):
        from workflow import graph
        det = claim_detector.DetectionResult(
            claim="Bleach cures covid", confidence=0.95, is_misinformation=True, severity=9,
            status="pending", rationale="because")
        with mock.patch.object(graph, "detect_claim", return_value=det),              mock.patch.object(graph, "resolve_claim", return_value=("Bleach cures covid", True, 0.0)),              mock.patch.object(graph, "create_claim_node"), mock.patch.object(graph, "upsert_claim"),              mock.patch.object(graph, "create_audit_event") as audit,              mock.patch.object(graph, "trace_node", create=True):
            out = graph.detect_node({"text": "t"})
        self.assertEqual(out["detection_status"], "pending")
        audit.assert_called_once()
        self.assertEqual(audit.call_args.args[1], "claim_detected")


class TestReasoningEffort(unittest.TestCase):
    def _sent(self, model=None, effort="low"):
        fake = mock.Mock()
        fake.choices = [mock.Mock(message=mock.Mock(content="ok"))]
        create = mock.Mock(return_value=fake)
        with mock.patch.object(llm.client.chat.completions, "create", create),              mock.patch.object(llm, "REASONING_EFFORT", effort):
            llm.complete("p", model=model)
        return create.call_args.kwargs

    def test_TC226_gpt_oss_gets_low_reasoning_effort_by_default(self):
        self.assertEqual(self._sent("openai/gpt-oss-20b").get("reasoning_effort"), "low")

    def test_TC227_the_effort_can_be_raised_from_the_environment_setting(self):
        self.assertEqual(self._sent("openai/gpt-oss-20b", "high")["reasoning_effort"], "high")

    def test_TC228_models_without_reasoning_get_no_setting(self):
        self.assertNotIn("reasoning_effort", self._sent("llama-3.1-8b-instant"))

    def test_TC229_an_unknown_value_sends_no_setting_instead_of_an_invalid_one(self):
        for value in ("off", "", "turbo"):
            self.assertNotIn("reasoning_effort", self._sent("openai/gpt-oss-20b", value), value)


class TestGroqStats(unittest.TestCase):
    def test_TC216_calls_and_time_are_counted(self):
        before = llm.stats_snapshot()
        fake = mock.Mock()
        fake.choices = [mock.Mock(message=mock.Mock(content="hello"))]
        with mock.patch.object(llm.client.chat.completions, "create", return_value=fake):
            self.assertEqual(llm.complete("p"), "hello")
        after = llm.stats_snapshot()
        self.assertEqual(after["calls"] - before["calls"], 1)
        self.assertGreaterEqual(after["call_s"], before["call_s"])

    def test_TC217_rate_limit_waits_are_counted_separately(self):
        before = llm.stats_snapshot()
        err = llm.RateLimitError("slow down", response=mock.Mock(status_code=429, headers={}), body=None)
        fake = mock.Mock()
        fake.choices = [mock.Mock(message=mock.Mock(content="ok"))]
        with mock.patch.object(llm.client.chat.completions, "create", side_effect=[err, fake]), \
             mock.patch.object(llm.time, "sleep") as sleep, \
             mock.patch("builtins.print"):
            self.assertEqual(llm.complete("p"), "ok")
        after = llm.stats_snapshot()
        self.assertEqual(after["rate_limited"] - before["rate_limited"], 1)
        self.assertEqual(after["calls"] - before["calls"], 2)
        self.assertAlmostEqual(after["wait_s"] - before["wait_s"], sleep.call_args.args[0])


class TestPullJobReport(unittest.TestCase):
    def post(self, text="p"):
        return {"text": text, "source": "Vishvas News Hindi"}

    def test_TC218_timing_averages_split_groq_wait_and_other(self):
        job = PullJob()
        groq = {"calls": 1, "call_s": 4.0, "wait_s": 2.0, "rate_limited": 1}
        job.record_post("hi", self.post(), {"detection_status": "pending",
                        "timings": {"detect": 5.0, "trace": 3.0}}, 12.0, groq)
        job.record_post("hi", self.post(), {"detection_status": "pending",
                        "timings": {"detect": 3.0}}, 8.0, {"calls": 1, "call_s": 2.0, "wait_s": 0.0})
        t = job.snapshot()["timing"]
        self.assertEqual(t["posts"], 2)
        self.assertEqual(t["avg_post_s"], 10.0)
        self.assertEqual(t["avg_groq_s"], 3.0)
        self.assertEqual(t["avg_rate_limit_wait_s"], 1.0)
        self.assertEqual(t["avg_other_s"], 6.0)                   # 10 - 3 - 1
        self.assertEqual(t["avg_node_s"], {"detect": 4.0, "trace": 3.0})
        self.assertEqual(t["groq_calls"], 2)

    def test_TC219_dropped_posts_are_counted_by_reason_and_listed(self):
        job = PullJob()
        drop = {"detection_status": "dropped", "detection_drop_code": "not_misinformation",
                "detection_drop_reason": "model judged it NOT misinformation (severity 1/10)",
                "detection_rationale": "It is a fact-check."}
        job.record_post("hi", self.post("Fact Check: video is old"), drop, 5.0, {})
        job.record_post("mr", self.post("b"), {"detection_status": "pending"}, 9.0, {})
        job.record_post("te", self.post("c"), {**drop, "detection_drop_code": "low_confidence_low_severity"}, 4.0, {})
        self.assertEqual(job.snapshot()["drop_reasons"],
                         {"not_misinformation": 1, "low_confidence_low_severity": 1})
        drops = job.report()["drops"]
        self.assertEqual(len(drops), 2)
        self.assertEqual(drops[0]["language"], "hi")
        self.assertEqual(drops[0]["model_rationale"], "It is a fact-check.")
        self.assertIn("Fact Check", drops[0]["text"])

    def test_TC220_the_status_stays_small_and_the_drop_list_is_capped(self):
        job = PullJob()
        for i in range(100):
            job.record_post("en", self.post(str(i)), {"detection_status": "dropped",
                            "detection_drop_code": "not_misinformation"}, 1.0, {})
        self.assertNotIn("drops", job.snapshot())
        self.assertEqual(len(job.report()["drops"]), 60)
        self.assertEqual(job.report()["drops"][-1]["text"], "99")

    def test_TC221_a_new_run_starts_with_clean_diagnostics(self):
        job = PullJob()
        job.record_post("en", self.post(), {"detection_status": "dropped"}, 1.0, {})
        job.start(lambda j: None)
        import time
        time.sleep(0.2)
        self.assertEqual(job.snapshot()["timing"]["posts"], 0)
        self.assertEqual(job.report()["drops"], [])

    def test_TC222_the_report_endpoint_returns_the_job_diagnostics(self):
        import main
        from fastapi.testclient import TestClient
        job = PullJob()
        job.record_post("hi", self.post(), {"detection_status": "dropped",
                        "detection_drop_code": "not_misinformation"}, 5.0, {})
        with mock.patch.object(main, "pull_job", job):
            body = TestClient(main.app).get("/api/ingest/report").json()
        self.assertEqual(body["drop_reasons"], {"not_misinformation": 1})
        self.assertEqual(len(body["drops"]), 1)
        self.assertEqual(body["timing"]["posts"], 1)


class TestPullLoopRecordsDiagnostics(unittest.TestCase):
    def test_TC223_a_pull_records_timing_and_drop_reasons_for_every_post(self):
        import main

        class Graph:
            n = 0
            def invoke(self, state):
                Graph.n += 1
                if Graph.n % 2:
                    return {"detection_status": "dropped", "detection_drop_code": "not_misinformation",
                            "detection_drop_reason": "no", "timings": {"detect": 1.0}}
                return {"detection_status": "pending", "timings": {"detect": 1.0, "trace": 2.0}}

        posts = [{"text": f"t{i}", "language": "en", "source": "s", "platform": "rss", "url": f"u{i}"}
                 for i in range(8)]
        job = PullJob()
        with mock.patch.object(main, "fetch_posts_by_language", return_value={"en": posts}),              mock.patch.object(main, "misinformation_graph", Graph()),              mock.patch.object(main, "PULL_MAX_TRIES_PER_LANGUAGE", 8),              mock.patch("builtins.print") as out:
            main._run_pull_by_language(job, {}, 2)
        snap = job.snapshot()
        self.assertEqual(snap["kept"], 2)
        self.assertEqual(snap["timing"]["posts"], 4)                  # 2 dropped + 2 kept
        self.assertEqual(snap["drop_reasons"], {"not_misinformation": 2})
        self.assertEqual(snap["timing"]["avg_node_s"]["trace"], 2.0)
        lines = [c.args[0] for c in out.call_args_list if c.args and "[pull]" in str(c.args[0])]
        self.assertEqual(len(lines), 4)
        self.assertTrue(any("DROPPED: no" in l for l in lines))


if __name__ == "__main__":
    unittest.main(verbosity=2)
