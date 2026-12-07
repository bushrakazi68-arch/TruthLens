"""
Tests for the per-language pull: "5 claims in each of Telugu, Hindi, English and
Marathi", working past posts the detector drops.

Offline: fetching, the agents and Neo4j are stand-ins. These check the loop's
decisions (what counts as a claim, when to stop, fairness between languages,
honest shortfalls), not third-party services.

Run from backend/:

    python -m unittest tests.test_pull_languages -v
"""

import copy
import os
import sys
import time
import unittest
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from agents.claim_detector import DetectorUnavailable  # noqa: E402
from ingestion import ingestion_manager as im  # noqa: E402
from pull_job import PullJob  # noqa: E402


def wait_until(predicate, timeout=8.0, interval=0.01):
    end = time.time() + timeout
    while time.time() < end:
        if predicate():
            return True
        time.sleep(interval)
    return False


def pool(lang, n, keep_every=1):
    """n posts for a language. A post is dropped by the (fake) detector unless
    its index is a multiple of `keep_every`."""
    return [{"text": f"{lang}-{i}", "language": lang, "platform": "rss", "source": lang,
             "url": f"http://x/{lang}/{i}", "suspicion_score": 1.0 - i * 0.01,
             "_keep": i % keep_every == 0} for i in range(n)]


class FakeGraph:
    """Stands in for the four-agent graph: decides keep/drop from the post."""
    def __init__(self, by_text):
        self.by_text = by_text
        self.seen = []

    def invoke(self, state):
        self.seen.append(state["text"])
        post = self.by_text[state["text"]]
        if post.get("_raise"):
            raise RuntimeError("groq down")
        if post.get("_unavailable"):
            raise DetectorUnavailable("rate limited")
        return {"detection_status": "pending" if post["_keep"] else "dropped"}


class TestPullByLanguage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        from fastapi.testclient import TestClient
        cls.main = main
        cls.client = TestClient(main.app)

    def setUp(self):
        self.main.pull_job = PullJob()
        im._seen_hashes.clear()
        self.addCleanup(im._seen_hashes.clear)

    def _run(self, pools, per_language=5, tries=15):
        by_text = {p["text"]: p for posts in pools.values() for p in posts}
        graph = FakeGraph(by_text)
        patches = [
            mock.patch.object(self.main, "fetch_posts_by_language", return_value=pools),
            mock.patch.object(self.main, "misinformation_graph", graph),
            mock.patch.object(self.main, "_database_ready", return_value=True),
            mock.patch.object(self.main, "PULL_MAX_TRIES_PER_LANGUAGE", tries),
            mock.patch.object(self.main, "PULL_CLAIMS_PER_LANGUAGE", 5),
        ]
        for p in patches:
            p.start()
        try:
            r = self.client.post(f"/api/ingest/bulk/background?per_language={per_language}")
            self.assertEqual(r.status_code, 200)
            self.assertTrue(wait_until(
                lambda: self.client.get("/api/ingest/status").json()["state"] in ("done", "error")))
            return self.client.get("/api/ingest/status").json(), graph
        finally:
            for p in patches:
                p.stop()

    def _all_languages(self, n=10, keep_every=1):
        return {"te": pool("te", n, keep_every), "hi": pool("hi", n, keep_every),
                "en": pool("en", n, keep_every), "mr": pool("mr", n, keep_every)}

    # ── the headline behaviour ──────────────────────────────────────────
    def test_TC170_five_claims_in_each_of_four_languages_is_twenty(self):
        s, _ = self._run(self._all_languages())
        self.assertEqual(s["state"], "done")
        self.assertEqual(s["kept"], 20)
        self.assertEqual(s["target"], 20)
        for lang in ("te", "hi", "en", "mr"):
            self.assertEqual(s["by_language"][lang]["kept"], 5)

    def test_TC171_when_nothing_is_dropped_exactly_five_posts_per_language_are_analysed(self):
        s, graph = self._run(self._all_languages())
        self.assertEqual(len(graph.seen), 20)
        self.assertEqual(s["processed"], 20)

    def test_TC172_dropped_posts_do_not_count_so_more_posts_are_tried(self):
        # Only every 2nd post survives: 10 posts must be tried to keep 5.
        s, graph = self._run(self._all_languages(n=12, keep_every=2))
        self.assertEqual(s["kept"], 20)
        self.assertEqual(s["by_language"]["te"]["tried"], 9)       # indexes 0,2,4,6,8 kept
        self.assertEqual(s["processed"], 36)

    def test_TC173_the_best_ranked_posts_are_analysed_first(self):
        _, graph = self._run({"te": pool("te", 10)})
        self.assertEqual(graph.seen, [f"te-{i}" for i in range(5)])

    # ── honest shortfalls ───────────────────────────────────────────────
    def test_TC174_a_language_with_too_few_usable_posts_ends_short_and_is_not_padded(self):
        pools = self._all_languages()
        pools["mr"] = pool("mr", 10, keep_every=5)                  # only indexes 0 and 5 survive
        s, _ = self._run(pools)
        self.assertEqual(s["by_language"]["mr"]["kept"], 2)
        self.assertEqual(s["by_language"]["te"]["kept"], 5)
        self.assertEqual(s["kept"], 17)

    def test_TC175_the_try_limit_stops_a_language_whose_posts_are_all_dropped(self):
        pools = self._all_languages(n=40)
        pools["en"] = pool("en", 40, keep_every=1000)               # only post 0 survives
        s, _ = self._run(pools, tries=15)
        self.assertEqual(s["by_language"]["en"]["tried"], 15)
        self.assertEqual(s["by_language"]["en"]["kept"], 1)

    def test_TC176_a_language_with_no_posts_is_left_out_of_the_target(self):
        pools = self._all_languages()
        pools["hi"] = []
        s, _ = self._run(pools)
        self.assertNotIn("hi", s["by_language"])
        self.assertEqual(s["target"], 15)
        self.assertEqual(s["kept"], 15)

    def test_TC177_no_posts_at_all_finishes_cleanly_with_nothing_kept(self):
        s, _ = self._run({"te": [], "hi": [], "en": [], "mr": []})
        self.assertEqual((s["state"], s["kept"], s["target"]), ("done", 0, 0))

    # ── fairness and robustness ─────────────────────────────────────────
    def test_TC178_languages_are_worked_in_turn_not_one_after_another(self):
        _, graph = self._run(self._all_languages())
        first_four = [t.split("-")[0] for t in graph.seen[:4]]
        self.assertEqual(first_four, ["te", "hi", "en", "mr"])

    def test_TC179_a_pipeline_error_is_counted_and_the_next_post_is_tried(self):
        pools = self._all_languages()
        pools["te"][0]["_raise"] = True
        with mock.patch("builtins.print"):
            s, _ = self._run(pools)
        self.assertEqual(s["failed"], 1)
        self.assertEqual(s["by_language"]["te"]["kept"], 5)
        self.assertEqual(s["by_language"]["te"]["tried"], 6)

    def test_TC196_a_post_the_model_could_not_judge_is_not_a_try_and_is_not_remembered(self):
        pools = self._all_languages()
        pools["te"][0]["_unavailable"] = True                       # one rate-limited answer
        s, _ = self._run(pools)
        self.assertEqual(s["state"], "done")
        self.assertEqual(s["failed"], 1)
        self.assertEqual(s["by_language"]["te"]["tried"], 5)         # not 6
        self.assertEqual(s["by_language"]["te"]["kept"], 5)
        self.assertNotIn(im._generate_hash("te-0"), im._seen_hashes)  # a later pull may retry it

    def test_TC197_a_run_of_unjudged_posts_stops_the_pull_with_a_clear_message(self):
        pools = self._all_languages()
        for posts in pools.values():
            for p in posts:
                p["_unavailable"] = True
        s, graph = self._run(pools)
        self.assertEqual(s["state"], "error")
        self.assertIn("rate-limited", s["error"])
        self.assertEqual(len(graph.seen), 3)                         # gave up, did not burn the pool
        self.assertEqual(len(im._seen_hashes), 0)

    def test_TC198_a_successful_post_resets_the_unavailable_streak(self):
        pools = {"te": pool("te", 12)}
        for i in (0, 1, 3, 4):                                       # 2 bad, 1 good, 2 bad: never 3 in a row
            pools["te"][i]["_unavailable"] = True
        s, _ = self._run(pools)
        self.assertEqual(s["state"], "done")
        self.assertEqual(s["by_language"]["te"]["kept"], 5)

    def test_TC180_the_per_language_target_can_be_changed_per_request(self):
        s, _ = self._run(self._all_languages(), per_language=2)
        self.assertEqual((s["kept"], s["target"]), (8, 8))

    def test_TC181_every_analysed_post_is_remembered_and_unused_ones_are_not(self):
        pools = self._all_languages()
        self._run(pools)
        analysed = {p["text"] for ps in pools.values() for p in ps[:5]}
        for ps in pools.values():
            for p in ps:
                seen = im._generate_hash(p["text"]) in im._seen_hashes
                self.assertEqual(seen, p["text"] in analysed, p["text"])

    def test_TC182_database_down_fails_fast_and_fetches_nothing(self):
        fetch = mock.Mock(return_value={})
        with mock.patch.object(self.main, "fetch_posts_by_language", fetch), \
             mock.patch.object(self.main, "_database_ready", return_value=False):
            self.client.post("/api/ingest/bulk/background")
            self.assertTrue(wait_until(
                lambda: self.client.get("/api/ingest/status").json()["state"] == "error"))
        fetch.assert_not_called()

    def test_TC183_an_explicit_max_total_still_runs_a_fixed_batch(self):
        fixed = [{"text": f"p{i}", "platform": "rss", "source": "x", "url": "u"} for i in range(3)]
        graph = mock.Mock()
        with mock.patch.object(self.main, "fetch_all_posts", return_value=fixed) as fetch, \
             mock.patch.object(self.main, "fetch_posts_by_language") as by_lang, \
             mock.patch.object(self.main, "misinformation_graph", graph), \
             mock.patch.object(self.main, "_database_ready", return_value=True):
            self.client.post("/api/ingest/bulk/background?max_total=3")
            self.assertTrue(wait_until(
                lambda: self.client.get("/api/ingest/status").json()["state"] == "done"))
        by_lang.assert_not_called()
        self.assertEqual(fetch.call_args.kwargs["max_total"], 3)
        self.assertEqual(graph.invoke.call_count, 3)

    def test_TC184_the_snapshot_is_a_copy_so_readers_cannot_change_job_state(self):
        job = PullJob()
        job.set(by_language={"te": {"kept": 1, "target": 5, "tried": 1}})
        snap = job.snapshot()
        snap["by_language"]["te"]["kept"] = 99
        self.assertEqual(job.snapshot()["by_language"]["te"]["kept"], 1)


class TestDetectorUnavailable(unittest.TestCase):
    def test_TC199_an_empty_model_answer_raises_instead_of_looking_like_a_drop(self):
        from agents import claim_detector
        with mock.patch.object(claim_detector, "complete", return_value=""):
            with self.assertRaises(DetectorUnavailable):
                claim_detector.detect_claim("anything")

    def test_TC200_the_detect_endpoint_answers_503_when_the_model_is_unavailable(self):
        import main
        from fastapi.testclient import TestClient
        with mock.patch.object(main, "detect_claim", side_effect=DetectorUnavailable("rate limited")):
            r = TestClient(main.app).post("/api/claims/detect?text=hello")
        self.assertEqual(r.status_code, 503)


# --------------------------------------------------------------------------
# Fetching: grouping by language and "seen" handling
# --------------------------------------------------------------------------
def raw(text, lang_hint=None, source="x"):
    p = {"text": text, "platform": "rss", "source": source, "url": "http://x/" + text[:6]}
    if lang_hint:
        p["language_hint"] = lang_hint
    return p


TELUGU = "వైరల్ వీడియో: ఈ అద్భుత చికిత్స క్యాన్సర్‌ను నయం చేస్తుంది"
HINDI = "वायरल वीडियो: सरकार सच्चाई छिपा रही है"
MARATHI = "व्हायरल मेसेज: हा चमत्कारिक उपाय सत्य आहे"
ENGLISH = "Miracle cure they don't want you to know about"


class TestFetchByLanguage(unittest.TestCase):
    def setUp(self):
        im._seen_hashes.clear()
        self.addCleanup(im._seen_hashes.clear)
        self.feed = [raw(TELUGU), raw(HINDI), raw(MARATHI, "mr"), raw(ENGLISH),
                     raw("Plain English weather report for tomorrow")]

    def _fetch(self, feed=None):
        # A real fetch builds fresh dicts every time, and the manager consumes
        # each post's language hint, so hand it a fresh copy per call.
        fresh = copy.deepcopy(feed or self.feed)
        with mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=fresh) as rss:
            return im.fetch_posts_by_language(), rss

    def test_TC185_posts_are_grouped_by_language(self):
        pools, _ = self._fetch()
        self.assertEqual({k: len(v) for k, v in pools.items()}, {"te": 1, "hi": 1, "en": 2, "mr": 1})

    def test_TC186_each_group_is_ranked_best_suspicion_first(self):
        pools, _ = self._fetch()
        scores = [p["suspicion_score"] for p in pools["en"]]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertEqual(pools["en"][0]["text"], ENGLISH)

    def test_TC187_fetching_does_not_mark_anything_as_seen(self):
        self._fetch()
        self.assertEqual(len(im._seen_hashes), 0)

    def test_TC188_a_post_marked_seen_is_not_offered_again(self):
        pools, _ = self._fetch()
        im.mark_seen(pools["te"][0])
        pools2, _ = self._fetch()
        self.assertEqual(len(pools2["te"]), 0)
        self.assertEqual(len(pools2["hi"]), 1)               # the others are still offered

    def test_TC189_duplicates_inside_one_fetch_are_removed(self):
        pools, _ = self._fetch(self.feed + [raw(TELUGU)])
        self.assertEqual(len(pools["te"]), 1)

    def test_TC190_more_posts_are_requested_per_rss_feed_than_in_a_fixed_batch(self):
        _, rss = self._fetch()
        self.assertEqual(rss.call_args.kwargs["max_per_feed"], 10)

    def test_TC192_a_fact_checker_post_is_tried_before_equally_scored_general_news(self):
        feed = [raw("Council approves new road budget", source="BBC Hindi"),
                raw("Video of road collapse is old, not recent", source="Vishvas News Hindi")]
        pools, _ = self._fetch(feed)
        self.assertEqual([p["source"] for p in pools["en"]], ["Vishvas News Hindi", "BBC Hindi"])

    def test_TC193_the_bonus_changes_the_order_only_not_the_suspicion_score(self):
        feed = [raw("Video of road collapse is old, not recent", source="Factly Telugu")]
        pools, _ = self._fetch(feed)
        post = pools["en"][0]
        self.assertEqual(post["suspicion_score"], 0.0)               # spread predictor input untouched
        self.assertAlmostEqual(post["rank_score"], im.FACT_CHECK_RANK_BONUS)

    def test_TC194_a_clearly_more_suspicious_post_still_outranks_a_fact_checker(self):
        feed = [raw(ENGLISH + " BREAKING!!! hoax cover-up exposed", source="youtube"),
                raw("Video of road collapse is old, not recent", source="Newsmeter Telugu")]
        pools, _ = self._fetch(feed)
        self.assertEqual(pools["en"][0]["source"], "youtube")

    def test_TC195_fact_checker_detection_matches_the_configured_outlets(self):
        for name in ("Vishvas News Hindi", "Newsmeter Telugu", "Factly Telugu",
                     "FactCrescendo Marathi", "BOOM Hindi", "Snopes", "PolitiFact"):
            self.assertTrue(im._is_fact_checker(name), name)
        for name in ("BBC Hindi", "Aaj Tak", "TV9 Telugu", "youtube", "", None):
            self.assertFalse(im._is_fact_checker(name), name)

    def test_TC191_a_capped_fetch_marks_only_the_posts_it_returns(self):
        feed = [raw(f"{ENGLISH} variant {i}") for i in range(6)]
        with mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=feed), \
             mock.patch.object(im, "LANGUAGE_QUOTA", {}):
            chosen = im.fetch_all_posts(max_total=2)
        self.assertEqual(len(chosen), 2)
        self.assertEqual(len(im._seen_hashes), 2)            # the 4 unchosen stay available


if __name__ == "__main__":
    unittest.main(verbosity=2)
