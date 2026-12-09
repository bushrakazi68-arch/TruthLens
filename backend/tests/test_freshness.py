"""
Tests for "live" content: posts older than the freshness window are not pulled.

Offline: no network. Run from backend/:

    python -m unittest tests.test_freshness -v
"""

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from ingestion import freshness  # noqa: E402
from ingestion import ingestion_manager as im  # noqa: E402
from ingestion import news_ingestion, youtube_ingestion  # noqa: E402

NOW = datetime(2026, 12, 9, 12, 0, 0, tzinfo=timezone.utc)


def rfc822(days_ago):
    return (NOW - timedelta(days=days_ago)).strftime("%a, %d %b %Y %H:%M:%S GMT")


def iso(days_ago):
    return (NOW - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


class TestParsing(unittest.TestCase):
    def test_TC230_rss_and_iso_dates_both_parse_to_the_same_instant(self):
        a = freshness.parse_published("Wed, 09 Dec 2026 12:00:00 GMT")
        b = freshness.parse_published("2026-12-09T12:00:00Z")
        self.assertEqual(a, b)
        self.assertEqual(a, NOW)

    def test_TC231_offsets_are_converted_to_utc(self):
        self.assertEqual(freshness.parse_published("Wed, 09 Dec 2026 17:30:00 +0530"), NOW)
        self.assertEqual(freshness.parse_published("2026-12-09T17:30:00+05:30"), NOW)

    def test_TC232_a_date_without_a_timezone_is_taken_as_utc(self):
        self.assertEqual(freshness.parse_published("2026-12-09T12:00:00"), NOW)

    def test_TC233_missing_or_garbage_dates_give_none(self):
        for bad in ("", None, "yesterday-ish", "13/45/2026", 12345):
            self.assertIsNone(freshness.parse_published(bad), bad)
            self.assertIsNone(freshness.age_days(bad), bad)

    def test_TC234_age_in_days(self):
        self.assertAlmostEqual(freshness.age_days(iso(2.5), NOW), 2.5, places=3)


class TestIsFresh(unittest.TestCase):
    def test_TC235_inside_the_window_is_fresh_outside_is_not(self):
        self.assertTrue(freshness.is_fresh(iso(6.9), 7, NOW))
        self.assertTrue(freshness.is_fresh(rfc822(0.1), 7, NOW))
        self.assertFalse(freshness.is_fresh(iso(7.1), 7, NOW))
        self.assertFalse(freshness.is_fresh(rfc822(579), 7, NOW))     # the YouTube median

    def test_TC236_a_post_with_no_date_is_kept(self):
        self.assertTrue(freshness.is_fresh("", 7, NOW))
        self.assertTrue(freshness.is_fresh(None, 7, NOW))
        self.assertTrue(freshness.is_fresh("not a date", 7, NOW))

    def test_TC237_a_slightly_future_date_counts_as_fresh(self):
        self.assertTrue(freshness.is_fresh(iso(-0.2), 7, NOW))

    def test_TC238_a_limit_of_zero_turns_the_filter_off(self):
        self.assertTrue(freshness.is_fresh(iso(5000), 0, NOW))
        self.assertTrue(freshness.is_fresh(iso(5000), -1, NOW))

    def test_TC239_the_default_window_is_seven_days_and_is_read_from_the_environment(self):
        with mock.patch.dict(os.environ, {"MAX_POST_AGE_DAYS": "3"}):
            self.assertEqual(freshness._max_age_days(), 3.0)
        with mock.patch.dict(os.environ, {"MAX_POST_AGE_DAYS": "junk"}):
            self.assertEqual(freshness._max_age_days(), 7.0)
        env = {k: v for k, v in os.environ.items() if k != "MAX_POST_AGE_DAYS"}
        with mock.patch.dict(os.environ, env, clear=True):
            self.assertEqual(freshness._max_age_days(), 7.0)

    def test_TC240_cutoff_is_an_iso_timestamp_n_days_back_or_none_when_off(self):
        self.assertEqual(freshness.cutoff_iso(7, NOW), "2026-12-02T12:00:00Z")
        self.assertIsNone(freshness.cutoff_iso(0, NOW))


class TestSourceRequests(unittest.TestCase):
    def test_TC241_youtube_asks_for_newest_first_inside_the_window(self):
        fake = mock.MagicMock()
        fake.search.return_value.list.return_value.execute.return_value = {"items": []}
        with mock.patch.object(youtube_ingestion, "youtube", fake), \
             mock.patch.object(youtube_ingestion, "MAX_POST_AGE_DAYS", 7):
            youtube_ingestion.fetch_youtube_videos()
        kwargs = fake.search.return_value.list.call_args.kwargs
        self.assertEqual(kwargs["order"], "date")
        self.assertRegex(kwargs["publishedAfter"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertTrue(freshness.is_fresh(kwargs["publishedAfter"], 7.1))

    def test_TC242_youtube_with_the_filter_off_still_sorts_by_date(self):
        fake = mock.MagicMock()
        fake.search.return_value.list.return_value.execute.return_value = {"items": []}
        with mock.patch.object(youtube_ingestion, "youtube", fake), \
             mock.patch.object(youtube_ingestion, "MAX_POST_AGE_DAYS", 0):
            youtube_ingestion.fetch_youtube_videos()
        kwargs = fake.search.return_value.list.call_args.kwargs
        self.assertEqual(kwargs["order"], "date")
        self.assertNotIn("publishedAfter", kwargs)

    def test_TC243_newsapi_gets_a_from_date_in_the_format_it_accepts(self):
        fake = mock.Mock()
        fake.get_everything.return_value = {"articles": []}
        with mock.patch.object(news_ingestion, "news_client", fake), \
             mock.patch.object(news_ingestion, "MAX_POST_AGE_DAYS", 3):
            news_ingestion.fetch_news_articles()
        from_param = fake.get_everything.call_args.kwargs["from_param"]
        # NewsAPI answers 'Date input should be in format YYYY-MM-DDTHH:MM:SS' to a trailing Z.
        self.assertRegex(from_param, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")

    def test_TC244_newsapi_lookback_is_capped_at_what_the_free_plan_serves(self):
        fake = mock.Mock()
        fake.get_everything.return_value = {"articles": []}
        with mock.patch.object(news_ingestion, "news_client", fake), \
             mock.patch.object(news_ingestion, "MAX_POST_AGE_DAYS", 365):
            news_ingestion.fetch_news_articles()
        from_param = fake.get_everything.call_args.kwargs["from_param"]
        age = freshness.age_days(from_param)
        self.assertLessEqual(age, freshness.NEWSAPI_MAX_LOOKBACK_DAYS + 0.01)

    def test_TC245_newsapi_with_the_filter_off_sends_no_from_date(self):
        fake = mock.Mock()
        fake.get_everything.return_value = {"articles": []}
        with mock.patch.object(news_ingestion, "news_client", fake), \
             mock.patch.object(news_ingestion, "MAX_POST_AGE_DAYS", 0):
            news_ingestion.fetch_news_articles()
        self.assertNotIn("from_param", fake.get_everything.call_args.kwargs)


def post(text, published, source="x", lang_hint=None):
    p = {"text": text, "source": source, "platform": "rss", "url": "http://x/" + text[:8],
         "published_at": published}
    if lang_hint:
        p["language_hint"] = lang_hint
    return p


class TestGatherDropsStalePosts(unittest.TestCase):
    def setUp(self):
        im._seen_hashes.clear()
        self.addCleanup(im._seen_hashes.clear)

    def _gather(self, feed):
        with mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=feed[:0]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=feed), \
             mock.patch.object(freshness, "MAX_POST_AGE_DAYS", 7), \
             mock.patch("builtins.print") as out:
            posts = im._gather_posts()
        return posts, [str(c.args[0]) for c in out.call_args_list if c.args]

    def test_TC246_old_posts_are_dropped_fresh_and_undated_are_kept(self):
        feed = [
            post("fresh rss item one", rfc822(0.5), "BBC News"),
            post("fresh iso item two", iso(2), "youtube"),
            post("old youtube video a year back", iso(400), "youtube"),
            post("ancient who bulletin", rfc822(2303), "WHO"),
            post("item with no date at all", "", "Sakshi"),
        ]
        posts, _ = self._gather(feed)
        texts = {p["text"] for p in posts}
        self.assertEqual(texts, {"fresh rss item one", "fresh iso item two", "item with no date at all"})

    def test_TC247_the_log_says_how_many_were_dropped_and_from_where(self):
        feed = [post(f"old {i}", rfc822(30), "WHO") for i in range(3)] + \
               [post("old once", rfc822(30), "BBC Telugu"), post("new one", rfc822(1), "BBC Telugu")]
        _, lines = self._gather(feed)
        line = next(l for l in lines if l.startswith("[fresh]"))
        self.assertIn("dropped 4 posts older than 7 days", line)
        self.assertIn("WHO=3", line)
        self.assertIn("BBC Telugu=1", line)

    def test_TC248_nothing_is_logged_when_nothing_is_stale(self):
        _, lines = self._gather([post("only a fresh item", rfc822(0.2))])
        self.assertFalse([l for l in lines if l.startswith("[fresh]")])

    def test_TC249_language_pools_contain_only_fresh_posts(self):
        telugu_new = "వైరల్ వీడియో: ఈ అద్భుత చికిత్స క్యాన్సర్‌ను నయం చేస్తుంది"
        telugu_old = "పాత వార్త: ఈ అద్భుత చికిత్స గురించి పాత వీడియో వైరల్"
        feed = [post(telugu_new, rfc822(1), "Sakshi"), post(telugu_old, rfc822(300), "Vishvas News Telugu")]
        with mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=feed), \
             mock.patch.object(freshness, "MAX_POST_AGE_DAYS", 7), \
             mock.patch("builtins.print"):
            pools = im.fetch_posts_by_language()
        self.assertEqual([p["text"] for p in pools["te"]], [telugu_new])


if __name__ == "__main__":
    unittest.main(verbosity=2)
