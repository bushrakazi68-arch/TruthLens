"""
Tests for the background "pull live" job and its HTTP endpoints.

Offline: the network fetch, the agents and Neo4j are replaced with stand-ins, so
these check the job's behaviour (start returns at once, progress is reported,
one run at a time, failures are reported honestly) and not third-party services.

Run from backend/:

    python -m unittest tests.test_pull -v
"""

import os
import sys
import threading
import time
import unittest
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from pull_job import PullError, PullJob  # noqa: E402


def wait_until(predicate, timeout=5.0, interval=0.01):
    end = time.time() + timeout
    while time.time() < end:
        if predicate():
            return True
        time.sleep(interval)
    return False


def finished(job):
    return job.snapshot()["state"] in ("done", "error")


# --------------------------------------------------------------------------
# The job itself
# --------------------------------------------------------------------------
class TestPullJob(unittest.TestCase):
    def test_TC87_start_returns_immediately_and_reports_running(self):
        gate = threading.Event()
        job = PullJob()
        t0 = time.time()
        started, snap = job.start(lambda j: gate.wait(5))
        self.assertLess(time.time() - t0, 0.5, "start() must not wait for the work")
        self.assertTrue(started)
        self.assertEqual(snap["state"], "running")
        self.assertEqual(snap["run_id"], 1)
        gate.set()
        self.assertTrue(wait_until(lambda: finished(job)))
        self.assertEqual(job.snapshot()["state"], "done")

    def test_TC88_progress_counters_are_visible_while_running(self):
        gate = threading.Event()

        def runner(j):
            j.set(phase="analysing posts", selected=3)
            j.bump("processed")
            j.bump("processed")
            gate.wait(5)

        job = PullJob()
        job.start(runner)
        self.assertTrue(wait_until(lambda: job.snapshot()["processed"] == 2))
        snap = job.snapshot()
        self.assertEqual((snap["state"], snap["phase"], snap["selected"], snap["processed"]),
                         ("running", "analysing posts", 3, 2))
        gate.set()
        self.assertTrue(wait_until(lambda: finished(job)))

    def test_TC89_only_one_run_at_a_time(self):
        gate = threading.Event()
        calls = []
        job = PullJob()
        job.start(lambda j: (calls.append(1), gate.wait(5)))
        started, snap = job.start(lambda j: calls.append(2))
        self.assertFalse(started)
        self.assertEqual(snap["state"], "running")
        gate.set()
        self.assertTrue(wait_until(lambda: finished(job)))
        self.assertEqual(calls, [1], "the second run must not have executed")

    def test_TC90_a_finished_job_can_be_started_again_with_a_new_run_id(self):
        job = PullJob()
        job.start(lambda j: None)
        self.assertTrue(wait_until(lambda: finished(job)))
        started, snap = job.start(lambda j: None)
        self.assertTrue(started)
        self.assertEqual(snap["run_id"], 2)
        self.assertEqual(snap["processed"], 0)          # counters reset

    def test_TC91_a_known_failure_is_reported_with_its_message(self):
        def runner(j):
            raise PullError("The graph database is unreachable.")
        job = PullJob()
        job.start(runner)
        self.assertTrue(wait_until(lambda: finished(job)))
        snap = job.snapshot()
        self.assertEqual((snap["state"], snap["error"]), ("error", "The graph database is unreachable."))

    def test_TC92_an_unexpected_crash_never_leaks_internals(self):
        def runner(j):
            raise RuntimeError("secret connection string bolt://user:pass@host")
        job = PullJob()
        with mock.patch("builtins.print"):
            job.start(runner)
            self.assertTrue(wait_until(lambda: finished(job)))
        snap = job.snapshot()
        self.assertEqual(snap["state"], "error")
        self.assertNotIn("secret", snap["error"])
        self.assertNotIn("bolt://", snap["error"])

    def test_TC93_snapshot_exposes_timing_and_hides_internal_fields(self):
        job = PullJob()
        job.start(lambda j: None)
        self.assertTrue(wait_until(lambda: finished(job)))
        snap = job.snapshot()
        self.assertNotIn("_started", snap)
        self.assertNotIn("_finished", snap)
        self.assertIsNotNone(snap["started_at"])
        self.assertIsNotNone(snap["finished_at"])
        self.assertGreaterEqual(snap["elapsed_s"], 0.0)

    def test_TC94_idle_before_any_run(self):
        snap = PullJob().snapshot()
        self.assertEqual((snap["state"], snap["run_id"], snap["started_at"]), ("idle", 0, None))


# --------------------------------------------------------------------------
# The HTTP endpoints, on the real app with the pipeline stubbed
# --------------------------------------------------------------------------
POSTS = [{"text": f"claim {i}", "platform": "rss", "source": "x", "url": f"http://x/{i}"}
         for i in range(3)]


class TestPullEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        from fastapi.testclient import TestClient
        cls.main = main
        cls.client = TestClient(main.app)       # no lifespan: no seeding thread

    def setUp(self):
        self.main.pull_job = PullJob()          # fresh state per test
        self.fetch = mock.Mock(return_value=POSTS)
        self.graph = mock.Mock()
        self.patches = [
            mock.patch.object(self.main, "fetch_all_posts", self.fetch),
            mock.patch.object(self.main, "misinformation_graph", self.graph),
            mock.patch.object(self.main, "_database_ready", return_value=True),
            # These tests cover the job mechanics on a fixed batch; the
            # per-language mode has its own tests in test_pull_languages.py.
            mock.patch.object(self.main, "PULL_CLAIMS_PER_LANGUAGE", 0),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)

    def _status(self):
        return self.client.get("/api/ingest/status").json()

    def test_TC95_post_returns_at_once_and_the_pull_finishes_in_the_background(self):
        gate = threading.Event()
        self.graph.invoke.side_effect = lambda state: gate.wait(5)

        t0 = time.time()
        r = self.client.post("/api/ingest/bulk/background")
        self.assertLess(time.time() - t0, 1.0, "the request must not wait for the pipeline")
        body = r.json()
        self.assertEqual((r.status_code, body["started"], body["already_running"]), (200, True, False))
        self.assertEqual(body["job"]["state"], "running")

        self.assertTrue(wait_until(lambda: self._status()["selected"] == 3))
        self.assertEqual(self._status()["state"], "running")
        gate.set()
        self.assertTrue(wait_until(lambda: self._status()["state"] == "done"))
        done = self._status()
        self.assertEqual((done["processed"], done["failed"], done["selected"]), (3, 0, 3))
        self.assertEqual(self.graph.invoke.call_count, 3)

    def test_TC96_a_second_request_while_running_does_not_start_another(self):
        gate = threading.Event()
        self.graph.invoke.side_effect = lambda state: gate.wait(5)
        self.client.post("/api/ingest/bulk/background")
        again = self.client.post("/api/ingest/bulk/background").json()
        self.assertEqual((again["started"], again["already_running"]), (False, True))
        gate.set()
        self.assertTrue(wait_until(lambda: self._status()["state"] == "done"))
        self.assertEqual(self.fetch.call_count, 1, "posts must be fetched only once")

    def test_TC97_one_failing_post_is_counted_and_the_rest_still_run(self):
        self.graph.invoke.side_effect = [None, RuntimeError("groq down"), None]
        with mock.patch("builtins.print"):
            self.client.post("/api/ingest/bulk/background")
            self.assertTrue(wait_until(lambda: self._status()["state"] == "done"))
        s = self._status()
        self.assertEqual((s["processed"], s["failed"]), (2, 1))

    def test_TC98_database_down_fails_fast_with_a_clear_message_and_fetches_nothing(self):
        with mock.patch.object(self.main, "_database_ready", return_value=False):
            self.client.post("/api/ingest/bulk/background")
            self.assertTrue(wait_until(lambda: self._status()["state"] == "error"))
        s = self._status()
        self.assertIn("graph database", s["error"])
        self.fetch.assert_not_called()
        self.graph.invoke.assert_not_called()

    def test_TC99_source_flags_and_batch_size_are_forwarded(self):
        self.client.post("/api/ingest/bulk/background?include_youtube=false&max_total=4")
        self.assertTrue(wait_until(lambda: self._status()["state"] == "done"))
        kwargs = self.fetch.call_args.kwargs
        self.assertEqual(kwargs["max_total"], 4)
        self.assertFalse(kwargs["include_youtube"])
        self.assertTrue(kwargs["include_news"])
        self.assertFalse(kwargs["include_twitter"])      # off unless asked for

    def test_TC100_default_batch_size_comes_from_the_environment_setting(self):
        self.client.post("/api/ingest/bulk/background")
        self.assertTrue(wait_until(lambda: self._status()["state"] == "done"))
        self.assertEqual(self.fetch.call_args.kwargs["max_total"], self.main.PULL_MAX_TOTAL)

    def test_TC101_status_before_any_pull_is_idle(self):
        s = self._status()
        self.assertEqual((s["state"], s["processed"]), ("idle", 0))

    def test_TC102_the_original_blocking_endpoint_still_works(self):
        self.graph.invoke.return_value = {"claim": "c"}
        r = self.client.post("/api/ingest/bulk?max_total=3")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["total_ingested"], 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
