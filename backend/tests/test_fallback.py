"""
Tests for the Gemini fallback: when Groq's daily quota runs out, answers come from
the fallback provider instead of failing, and Groq is left alone until it recovers.

Offline: both providers are stand-ins. Run from backend/:

    python -m unittest tests.test_fallback -v
"""

import io
import json
import os
import sys
import unittest
import urllib.error
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

import llm  # noqa: E402


def groq_ok(text="from groq"):
    r = mock.Mock()
    r.choices = [mock.Mock(message=mock.Mock(content=text))]
    return r


def rate_limit(message):
    return llm.RateLimitError(message, response=mock.Mock(status_code=429, headers={}), body=None)


DAILY = "Rate limit reached ... on tokens per day (TPD): Limit 200000, Used 199823. Please try again in 2m45.024s."
PER_MINUTE = "Rate limit reached ... on tokens per minute (TPM). Please try again in 4.2s."


class Base(unittest.TestCase):
    def setUp(self):
        self.patches = [
            mock.patch.object(llm, "GEMINI_API_KEY", "test-key"),
            mock.patch.object(llm, "_groq_blocked_until", 0.0),
            mock.patch.object(llm.time, "sleep"),
            mock.patch("builtins.print"),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.before = llm.stats_snapshot()

    def delta(self, key):
        return llm.stats_snapshot()[key] - self.before[key]


class TestWaitParsing(unittest.TestCase):
    def test_TC250_all_of_groqs_time_formats_are_understood(self):
        cases = {"try again in 7.18s": 7.18, "try again in 2m45.024s": 165.024,
                 "try again in 1h2m3s": 3723.0, "try again in 577ms": 0.577}
        for text, secs in cases.items():
            self.assertAlmostEqual(llm.groq_wait_seconds(text), secs, places=3, msg=text)

    def test_TC251_no_stated_wait_gives_none(self):
        self.assertIsNone(llm.groq_wait_seconds("something else went wrong"))

    def test_TC252_a_minutes_wait_is_no_longer_misread_as_a_one_second_backoff(self):
        # Before: "2m45s" did not match, so the code slept 1s, 2s, 4s and gave up in 7 seconds.
        self.assertGreater(llm.groq_wait_seconds(DAILY), 160)


class TestSwitching(Base):
    def test_TC253_groq_answers_and_the_fallback_is_not_used(self):
        with mock.patch.object(llm.client.chat.completions, "create", return_value=groq_ok()), \
             mock.patch.object(llm, "_gemini_complete") as gem:
            self.assertEqual(llm.complete("p"), "from groq")
        gem.assert_not_called()

    def test_TC254_a_daily_limit_switches_to_the_fallback_at_once_without_sleeping(self):
        create = mock.Mock(side_effect=rate_limit(DAILY))
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete", return_value="from gemini") as gem:
            self.assertEqual(llm.complete("p"), "from gemini")
        self.assertEqual(create.call_count, 1)                       # no retries
        llm.time.sleep.assert_not_called()
        gem.assert_called_once()
        self.assertEqual(self.delta("fallback_calls"), 1)

    def test_TC255_after_a_daily_limit_groq_is_skipped_until_the_wait_is_over(self):
        create = mock.Mock(side_effect=rate_limit(DAILY))
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete", return_value="g"):
            llm.complete("one")
            llm.complete("two")
            llm.complete("three")
        self.assertEqual(create.call_count, 1)                       # Groq asked only once
        self.assertGreater(llm.llm_status()["primary_paused_for_s"], 100)

    def test_TC256_groq_is_tried_again_once_its_wait_has_passed(self):
        create = mock.Mock(side_effect=[rate_limit(DAILY), groq_ok("back")])
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete", return_value="g"):
            self.assertEqual(llm.complete("one"), "g")
            with mock.patch.object(llm, "_groq_blocked_until", 0.0):   # the wait is over
                self.assertEqual(llm.complete("two"), "back")

    def test_TC257_a_short_per_minute_limit_is_slept_through_not_switched(self):
        create = mock.Mock(side_effect=[rate_limit(PER_MINUTE), groq_ok("later")])
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete") as gem:
            self.assertEqual(llm.complete("p"), "later")
        gem.assert_not_called()
        llm.time.sleep.assert_called_once()

    def test_TC258_if_groq_keeps_failing_the_fallback_gets_a_last_try(self):
        create = mock.Mock(side_effect=rate_limit(PER_MINUTE))
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete", return_value="last resort"):
            self.assertEqual(llm.complete("p"), "last resort")
        self.assertEqual(create.call_count, llm.MAX_ATTEMPTS)

    def test_TC259_a_non_rate_limit_failure_also_ends_in_the_fallback(self):
        create = mock.Mock(side_effect=RuntimeError("network down"))
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete", return_value="rescued"):
            self.assertEqual(llm.complete("p"), "rescued")

    def test_TC260_both_providers_failing_returns_an_empty_string(self):
        create = mock.Mock(side_effect=rate_limit(DAILY))
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete", return_value=""):
            self.assertEqual(llm.complete("p"), "")

    def test_TC261_the_threshold_is_configurable(self):
        create = mock.Mock(side_effect=[rate_limit(PER_MINUTE), groq_ok("x")])
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "FALLBACK_AFTER_WAIT_S", 2.0), \
             mock.patch.object(llm, "_gemini_complete", return_value="switched") as gem:
            self.assertEqual(llm.complete("p"), "switched")                 # 4.2s > 2s
        gem.assert_called_once()


class TestNoFallbackConfigured(Base):
    def setUp(self):
        super().setUp()
        p = mock.patch.object(llm, "GEMINI_API_KEY", "")
        p.start()
        self.addCleanup(p.stop)

    def test_TC262_without_a_key_behaviour_is_exactly_as_before(self):
        create = mock.Mock(side_effect=rate_limit(DAILY))
        with mock.patch.object(llm.client.chat.completions, "create", create), \
             mock.patch.object(llm, "_gemini_complete") as gem:
            self.assertEqual(llm.complete("p"), "")
        self.assertEqual(create.call_count, llm.MAX_ATTEMPTS)
        gem.assert_not_called()
        self.assertEqual(llm._groq_blocked_until, 0.0)

    def test_TC263_status_says_no_fallback_is_configured(self):
        st = llm.llm_status()
        self.assertFalse(st["fallback"]["configured"])
        self.assertIsNone(st["fallback"]["model"])


class TestGeminiCall(Base):
    def _response(self, payload):
        resp = mock.MagicMock()
        resp.read.return_value = json.dumps(payload).encode("utf-8")
        resp.__enter__.return_value = resp
        return resp

    def test_TC264_the_request_carries_the_key_in_a_header_not_the_url(self):
        ok = self._response({"candidates": [{"content": {"parts": [{"text": "hi "}, {"text": "there"}]}}]})
        with mock.patch.object(llm.urllib.request, "urlopen", return_value=ok) as urlopen:
            out = llm._gemini_complete("the prompt", 0.2)
        self.assertEqual(out, "hi there")
        req = urlopen.call_args.args[0]
        self.assertNotIn("test-key", req.full_url)
        self.assertEqual(req.get_header("X-goog-api-key"), "test-key")
        self.assertIn(llm.GEMINI_MODEL, req.full_url)
        body = json.loads(req.data)
        self.assertEqual(body["contents"][0]["parts"][0]["text"], "the prompt")
        self.assertEqual(body["generationConfig"]["temperature"], 0.2)

    def test_TC265_a_blocked_or_empty_answer_returns_an_empty_string(self):
        for payload in ({}, {"candidates": []}, {"promptFeedback": {"blockReason": "SAFETY"}}):
            with mock.patch.object(llm.urllib.request, "urlopen", return_value=self._response(payload)):
                self.assertEqual(llm._gemini_complete("p", 0), "", payload)

    def test_TC266_a_busy_moment_is_retried_once(self):
        busy = urllib.error.HTTPError("u", 503, "busy", {}, io.BytesIO(b"{}"))
        ok = self._response({"candidates": [{"content": {"parts": [{"text": "ok"}]}}]})
        with mock.patch.object(llm.urllib.request, "urlopen", side_effect=[busy, ok]):
            self.assertEqual(llm._gemini_complete("p", 0), "ok")

    def test_TC267_http_errors_and_timeouts_return_an_empty_string_and_never_raise(self):
        for err in (urllib.error.HTTPError("u", 400, "bad", {}, io.BytesIO(b"{}")),
                    urllib.error.HTTPError("u", 403, "denied", {}, io.BytesIO(b"{}")),
                    TimeoutError("slow"), OSError("down")):
            with mock.patch.object(llm.urllib.request, "urlopen", side_effect=err):
                self.assertEqual(llm._gemini_complete("p", 0), "")

    def test_TC268_the_key_is_never_printed_in_a_failure_message(self):
        err = urllib.error.HTTPError("https://x?key=test-key", 400, "bad", {}, io.BytesIO(b"{}"))
        with mock.patch.object(llm.urllib.request, "urlopen", side_effect=err), \
             mock.patch("builtins.print") as out:
            llm._gemini_complete("p", 0)
        printed = " ".join(str(c.args[0]) for c in out.call_args_list if c.args)
        self.assertNotIn("test-key", printed)

    def test_TC269_status_reports_the_fallback_without_the_key(self):
        st = llm.llm_status()
        self.assertTrue(st["fallback"]["configured"])
        self.assertEqual(st["fallback"]["model"], llm.GEMINI_MODEL)
        self.assertNotIn("test-key", json.dumps(st))


class TestReportShowsFallback(unittest.TestCase):
    def test_TC270_the_pull_report_counts_fallback_time_and_calls(self):
        from pull_job import PullJob
        job = PullJob()
        job.record_post("hi", {"text": "p"}, {"detection_status": "pending"}, 10.0,
                        {"calls": 0, "call_s": 0.0, "wait_s": 0.0,
                         "fallback_calls": 2, "fallback_s": 6.0})
        t = job.snapshot()["timing"]
        self.assertEqual(t["fallback_calls"], 2)
        self.assertEqual(t["avg_fallback_s"], 6.0)
        self.assertEqual(t["avg_other_s"], 4.0)                    # 10 - 6 (not double counted)

    def test_TC271_the_llm_status_endpoint_works_and_hides_keys(self):
        import main
        from fastapi.testclient import TestClient
        with mock.patch.object(llm, "GEMINI_API_KEY", "secret-123"):
            body = TestClient(main.app).get("/api/llm/status").json()
        self.assertEqual(body["primary"]["provider"], "groq")
        self.assertTrue(body["fallback"]["configured"])
        self.assertNotIn("secret-123", json.dumps(body))


if __name__ == "__main__":
    unittest.main(verbosity=2)
