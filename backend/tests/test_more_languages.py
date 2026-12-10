"""
Tests for the seven added languages (Bengali, Tamil, Kannada, Malayalam, Gujarati,
Punjabi, Urdu) and for how a pull chooses which languages to cover: the rotating
"auto" pull and the explicit language list.

Offline: feeds, the agents, Neo4j and the clock are stand-ins. These check
decisions (which script is which language, which feeds a pull downloads, which
languages come next, whether a pull's total stays constant), not third-party
services. Whether each live feed still answers was checked once by hand when the
feeds were chosen (see the note above RSS_FEEDS).

Run from backend/:

    python -m unittest tests.test_more_languages -v
"""

import os
import sys
import time
import unittest
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from ingestion import evidence_fetcher as ef  # noqa: E402
from ingestion import ingestion_manager as im  # noqa: E402
from ingestion import rss_ingestion as rss  # noqa: E402
from language import CORE_LANGUAGES, EXTRA_LANGUAGES, PULL_ORDER, detect_language  # noqa: E402
from pull_job import PullJob  # noqa: E402


def wait_until(predicate, timeout=8.0, interval=0.01):
    end = time.time() + timeout
    while time.time() < end:
        if predicate():
            return True
        time.sleep(interval)
    return False


SAMPLES = {
    "bn": "ভাইরাল ভিডিওতে বন্যার ছবি দেখানো হচ্ছে কলকাতায়",
    "ta": "சென்னையில் வெள்ளம் என்று பரவும் வீடியோ உண்மையா",
    "kn": "ಬೆಂಗಳೂರಿನಲ್ಲಿ ಪ್ರವಾಹ ಎಂದು ವೈರಲ್ ಆಗುತ್ತಿರುವ ವಿಡಿಯೋ",
    "ml": "കൊച്ചിയിൽ വെള്ളപ്പൊക്കം എന്ന പേരിൽ പ്രചരിക്കുന്ന വീഡിയോ",
    "gu": "અમદાવાદમાં પૂર આવ્યું હોવાનો વાયરલ વિડિયો",
    "pa": "ਅੰਮ੍ਰਿਤਸਰ ਵਿੱਚ ਹੜ੍ਹ ਦਾ ਵਾਇਰਲ ਵੀਡੀਓ ਦਾਅਵਾ",
    "ur": "کراچی میں سیلاب کی وائرل ویڈیو کا دعویٰ ہے",
}


class TestScriptDetection(unittest.TestCase):
    def test_TC396_each_new_script_is_read_as_its_language(self):
        for lang, text in SAMPLES.items():
            with self.subTest(lang=lang):
                self.assertEqual(detect_language(text), lang)

    def test_TC397_the_original_four_are_read_exactly_as_before(self):
        self.assertEqual(detect_language("హైదరాబాద్‌లో వరదలు వచ్చాయి"), "te")
        self.assertEqual(detect_language("दिल्ली में बाढ़ का वायरल वीडियो"), "hi")
        self.assertEqual(detect_language("मुंबईत पुराचा व्हायरल व्हिडिओ", hint="mr"), "mr")
        self.assertEqual(detect_language("Flood video from Delhi is viral"), "en")
        self.assertEqual(detect_language(""), "en")
        self.assertEqual(detect_language("12345 !!!"), "en")

    def test_TC398_arabic_script_is_urdu_only_with_evidence(self):
        arabic = "هذا خبر عاجل عن الطقس في المدينة"
        self.assertEqual(detect_language(arabic), "en")            # no Urdu-only letter, no hint
        self.assertEqual(detect_language(arabic, hint="ur"), "ur")  # an Urdu feed says so
        self.assertEqual(detect_language(SAMPLES["ur"]), "ur")      # Urdu-only letters

    def test_TC399_a_hint_never_overrides_the_script(self):
        self.assertEqual(detect_language("Flood video from Delhi", hint="ur"), "en")
        self.assertEqual(detect_language(SAMPLES["ta"], hint="mr"), "ta")

    def test_TC400_mixed_script_text_goes_to_the_dominant_script(self):
        self.assertEqual(detect_language("COVID-19 பற்றிய வைரல் செய்தி உண்மையா WHO"), "ta")
        # one stray Bengali word in an English post is still English
        self.assertEqual(detect_language("The minister said the report is false ভুয়া today in the city"), "en")

    def test_TC401_a_script_the_system_does_not_know_falls_back_to_english(self):
        self.assertEqual(detect_language("東京で洪水が発生したという動画"), "en")


class TestFeeds(unittest.TestCase):
    def test_TC402_every_pull_language_except_english_has_feeds(self):
        for lang in PULL_ORDER:
            if lang == "en":
                continue
            with self.subTest(lang=lang):
                self.assertGreaterEqual(len(rss.feeds_for_languages([lang])), 2)

    def test_TC403_every_mapped_feed_exists_and_every_fact_checker_is_a_known_feed(self):
        for name in rss.FEED_LANGUAGE:
            self.assertIn(name, rss.RSS_FEEDS)
        for lang, names in ef.FACT_CHECK_FEEDS.items():
            for n in names:
                self.assertIn(n, rss.RSS_FEEDS, n)
                if lang != "en":
                    self.assertEqual(rss.feed_language(n), lang, n)

    def test_TC404_urdu_feeds_carry_an_urdu_hint(self):
        for name, lang in rss.FEED_LANGUAGE.items():
            if lang == "ur":
                self.assertEqual(rss.FEED_LANGUAGE_HINT.get(name), "ur", name)

    def test_TC405_urls_are_unique_https_or_http(self):
        urls = list(rss.RSS_FEEDS.values())
        self.assertEqual(len(urls), len(set(urls)))
        self.assertTrue(all(u.startswith(("http://", "https://")) for u in urls))

    def test_TC406_a_pull_downloads_only_the_feeds_of_its_languages(self):
        fetched = []

        def fake(name, url, n):
            fetched.append(name)
            return []

        with mock.patch.object(rss, "_fetch_one", side_effect=fake):
            rss.fetch_rss_articles(max_per_feed=1, languages=["bn", "ta"])
        self.assertTrue(fetched)
        self.assertEqual({rss.feed_language(n) for n in fetched}, {"bn", "ta"})
        self.assertEqual(set(fetched), set(rss.feeds_for_languages(["bn", "ta"])))

    def test_TC407_no_language_filter_still_means_every_feed(self):
        with mock.patch.object(rss, "_fetch_one", return_value=[]) as one:
            rss.fetch_rss_articles(max_per_feed=1)
        self.assertEqual(one.call_count, len(rss.RSS_FEEDS))

    def test_TC408_the_default_pull_fetch_is_still_the_original_four(self):
        with mock.patch.object(im, "fetch_rss_articles", return_value=[]) as feeds, \
             mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]):
            im._gather_posts()
        self.assertEqual(tuple(feeds.call_args.kwargs["languages"]), CORE_LANGUAGES)

    def test_TC409_news_and_youtube_are_skipped_when_english_is_not_covered(self):
        with mock.patch.object(im, "fetch_rss_articles", return_value=[]), \
             mock.patch.object(im, "fetch_news_articles", return_value=[]) as news, \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]) as yt:
            im._gather_posts(languages=("bn", "ta"))
            news.assert_not_called()
            yt.assert_not_called()
            im._gather_posts(languages=("en", "bn"))
            news.assert_called_once()
            yt.assert_called_once()

    def test_TC410_posts_are_grouped_by_the_requested_languages_only(self):
        feed = [
            {"text": SAMPLES["bn"], "source": "ABP Ananda", "platform": "rss"},
            {"text": SAMPLES["ta"], "source": "BBC Tamil", "platform": "rss"},
            {"text": SAMPLES["ur"], "source": "BBC Urdu", "platform": "rss", "language_hint": "ur"},
        ]
        im._seen_hashes.clear()
        self.addCleanup(im._seen_hashes.clear)
        with mock.patch.object(im, "fetch_rss_articles", return_value=feed), \
             mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]):
            pools = im.fetch_posts_by_language(languages=("bn", "ur"))
        self.assertEqual(set(pools), {"bn", "ur"})
        self.assertEqual(len(pools["bn"]), 1)
        self.assertEqual(len(pools["ur"]), 1)


class TestMatching(unittest.TestCase):
    def test_TC411_every_new_script_yields_comparable_keywords(self):
        for lang, text in SAMPLES.items():
            with self.subTest(lang=lang):
                self.assertGreaterEqual(len(ef.keywords(text)), 2)

    def test_TC412_a_headline_is_matched_to_the_same_story_in_its_own_script(self):
        claim_kw = set()
        original_kw = ef.keywords(SAMPLES["bn"])
        same = {"text": "কলকাতায় বন্যার ছবি ভাইরাল: আসল ঘটনা", "language": "bn"}
        other = {"text": "দিল্লিতে নির্বাচনের ফল ঘোষণা হয়েছে", "language": "bn"}
        ranked = ef.rank_candidates(claim_kw, original_kw, [other, same])
        self.assertEqual(ranked[0]["text"], same["text"])
        self.assertGreater(ranked[0]["coverage"], ranked[1]["coverage"])

    def test_TC413_words_do_not_match_across_scripts(self):
        bn = ef.keywords(SAMPLES["bn"])
        ta = ef.keywords(SAMPLES["ta"])
        self.assertFalse(bn & ta)

    def test_TC414_the_ranking_vocabulary_scores_new_language_rumour_words(self):
        for text in ("ভাইরাল গুজব সাবধান", "வைரல் புரளி", "ವೈರಲ್ ವದಂತಿ", "വൈറൽ വ്യാജ",
                     "વાયરલ અફવા", "ਵਾਇਰਲ ਅਫਵਾਹ", "وائرل افواہ"):
            with self.subTest(text=text):
                self.assertGreater(im._suspicion_score(text), 0.0)

    def test_TC415_newschecker_counts_as_a_fact_checker_for_ranking(self):
        self.assertTrue(im._is_fact_checker("Newschecker Tamil"))


class TestChoosingLanguages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        cls.main = main

    def setUp(self):
        self.main._last_attempt.clear()
        self.addCleanup(self.main._last_attempt.clear)

    def test_TC416_the_default_is_the_original_four(self):
        for spec in ("", "core", "  CORE "):
            langs, mode = self.main._choose_pull_languages(spec)
            self.assertEqual(langs, list(CORE_LANGUAGES))
            self.assertEqual(mode, "core")

    def test_TC417_a_list_is_validated_deduplicated_and_put_in_standard_order(self):
        langs, mode = self.main._choose_pull_languages("ur, bn,bn ,ta")
        self.assertEqual(langs, ["bn", "ta", "ur"])
        self.assertEqual(mode, "custom")

    def test_TC418_an_unknown_language_is_refused_with_a_sentence(self):
        with self.assertRaises(ValueError) as cm:
            self.main._choose_pull_languages("bn,xx")
        self.assertIn("'xx'", str(cm.exception))
        self.assertIn("auto", str(cm.exception))

    def test_TC419_too_many_languages_are_refused(self):
        with mock.patch.object(self.main, "PULL_MAX_LANGUAGES", 3):
            with self.assertRaises(ValueError):
                self.main._choose_pull_languages("bn,ta,kn,ml")
            self.assertEqual(len(self.main._choose_pull_languages("bn,ta,kn")[0]), 3)

    def test_TC420_auto_takes_the_languages_covered_longest_ago(self):
        coverage = {l: {"last": 1000.0 + i, "count": 1} for i, l in enumerate(PULL_ORDER)}
        coverage["gu"]["last"] = 5.0          # oldest
        coverage["en"]["last"] = 10.0
        with mock.patch.object(self.main, "_language_coverage", return_value=coverage), \
             mock.patch.object(self.main, "PULL_GROUP_SIZE", 2):
            langs, mode = self.main._choose_pull_languages("auto")
        self.assertEqual(langs, ["gu", "en"])
        self.assertEqual(mode, "auto")

    def test_TC421_languages_never_covered_come_first_in_standard_order(self):
        with mock.patch.object(self.main, "_language_coverage", return_value={}):
            self.assertEqual(self.main._rotation_order(), list(PULL_ORDER))

    def test_TC422_repeated_auto_pulls_reach_every_language(self):
        """Three pulls of four languages cover all eleven, even if no claim is ever stored."""
        clock = [100.0]
        covered = []
        with mock.patch.object(self.main, "_language_coverage", return_value={}), \
             mock.patch.object(self.main.time, "time", side_effect=lambda: clock[0]):
            for _ in range(3):
                langs, _mode = self.main._choose_pull_languages("auto")
                covered += langs
                for l in langs:                       # what _run_pull_by_language records
                    self.main._last_attempt[l] = clock[0]
                clock[0] += 60
        self.assertEqual(set(covered), set(PULL_ORDER))

    def test_TC423_a_pulled_language_that_gave_no_claim_does_not_block_the_rotation(self):
        with mock.patch.object(self.main, "_language_coverage", return_value={}):
            self.main._last_attempt["te"] = 500.0
            self.assertNotEqual(self.main._rotation_order()[0], "te")
            self.assertEqual(self.main._rotation_order()[-1], "te")

    def test_TC424_a_database_error_falls_back_to_the_standard_order(self):
        with mock.patch("graph.neo4j_client.claim_coverage_by_language", side_effect=RuntimeError("down")):
            self.assertEqual(self.main._language_coverage(), {})

    def test_TC425_the_total_claims_stay_constant_whatever_the_number_of_languages(self):
        with mock.patch.object(self.main, "PULL_CLAIMS_PER_LANGUAGE", 2), \
             mock.patch.object(self.main, "PULL_CLAIMS_TOTAL", 0):
            t = self.main._claims_target_per_language
            self.assertEqual(t(4), 2)             # the original behaviour: 4 x 2 = 8
            self.assertEqual(t(1), 8)             # one language gets the whole total
            self.assertEqual(t(2), 4)
            self.assertEqual(t(3), 3)             # rounded up
            self.assertEqual(t(6), 2)
            for n in range(1, 7):
                self.assertLessEqual(t(n) * n, 8 + n - 1)   # never more than the total plus rounding

    def test_TC426_an_explicit_total_overrides_and_zero_keeps_the_fixed_batch(self):
        with mock.patch.object(self.main, "PULL_CLAIMS_PER_LANGUAGE", 5), \
             mock.patch.object(self.main, "PULL_CLAIMS_TOTAL", 12):
            self.assertEqual(self.main._claims_target_per_language(4), 3)
        with mock.patch.object(self.main, "PULL_CLAIMS_PER_LANGUAGE", 0):
            self.assertEqual(self.main._claims_target_per_language(4), 0)


class TestPullEndpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        from fastapi.testclient import TestClient
        cls.main = main
        cls.client = TestClient(main.app)

    def setUp(self):
        self.main.pull_job = PullJob()
        self.main._last_attempt.clear()
        im._seen_hashes.clear()
        self.addCleanup(im._seen_hashes.clear)
        self.addCleanup(self.main._last_attempt.clear)

    @staticmethod
    def pools(**sizes):
        return {
            lang: [{"text": f"{lang}-{i}", "language": lang, "platform": "rss", "source": lang,
                    "url": f"http://x/{lang}/{i}", "suspicion_score": 0.5} for i in range(n)]
            for lang, n in sizes.items()
        }

    def run_pull(self, query, pools, per_language_setting=2):
        graph = mock.Mock()
        graph.invoke.return_value = {"detection_status": "pending"}
        fetch = mock.Mock(return_value=pools)
        with mock.patch.object(self.main, "fetch_posts_by_language", fetch), \
             mock.patch.object(self.main, "misinformation_graph", graph), \
             mock.patch.object(self.main, "_database_ready", return_value=True), \
             mock.patch.object(self.main, "_language_coverage", return_value={}), \
             mock.patch.object(self.main, "PULL_CLAIMS_PER_LANGUAGE", per_language_setting), \
             mock.patch.object(self.main, "PULL_CLAIMS_TOTAL", 0):
            r = self.client.post("/api/ingest/bulk/background" + query)
            self.assertEqual(r.status_code, 200, r.text)
            self.assertTrue(wait_until(
                lambda: self.client.get("/api/ingest/status").json()["state"] in ("done", "error")))
        return fetch, self.client.get("/api/ingest/status").json()

    def test_TC427_the_default_pull_covers_the_original_four_as_before(self):
        fetch, st = self.run_pull("", self.pools(te=5, hi=5, en=5, mr=5))
        self.assertEqual(fetch.call_args.kwargs["languages"], list(CORE_LANGUAGES))
        self.assertEqual(st["languages"], list(CORE_LANGUAGES))
        self.assertEqual(st["mode"], "core")
        self.assertEqual(st["target"], 8)
        self.assertEqual(st["kept"], 8)

    def test_TC428_a_chosen_language_list_is_pulled_with_the_same_total(self):
        fetch, st = self.run_pull("?languages=bn,ta", self.pools(bn=9, ta=9))
        self.assertEqual(fetch.call_args.kwargs["languages"], ["bn", "ta"])
        self.assertEqual(st["mode"], "custom")
        self.assertEqual(st["target"], 8)                       # 2 languages x 4 = the same total
        self.assertEqual({k: v["target"] for k, v in st["by_language"].items()}, {"bn": 4, "ta": 4})
        self.assertEqual(st["kept"], 8)

    def test_TC429_one_language_gets_the_whole_total(self):
        _fetch, st = self.run_pull("?languages=kn", self.pools(kn=30))
        self.assertEqual(st["by_language"]["kn"]["target"], 8)
        self.assertEqual(st["kept"], 8)

    def test_TC430_auto_pulls_four_languages_and_records_them(self):
        fetch, st = self.run_pull("?languages=auto", self.pools(te=5, hi=5, en=5, mr=5))
        self.assertEqual(len(fetch.call_args.kwargs["languages"]), 4)
        self.assertEqual(st["mode"], "auto")
        self.assertEqual(st["target"], 8)

    def test_TC431_a_second_auto_pull_moves_on_to_the_next_languages(self):
        first, _ = self.run_pull("?languages=auto", self.pools(te=5, hi=5, en=5, mr=5))
        self.main.pull_job = PullJob()
        second, st = self.run_pull("?languages=auto", self.pools(bn=5, ta=5, kn=5, ml=5))
        self.assertEqual(first.call_args.kwargs["languages"], ["te", "hi", "en", "mr"])
        self.assertEqual(second.call_args.kwargs["languages"], ["bn", "ta", "kn", "ml"])

    def test_TC432_a_language_with_no_fresh_posts_is_listed_but_not_padded(self):
        _fetch, st = self.run_pull("?languages=bn,kn", self.pools(bn=9))   # no Kannada posts
        self.assertEqual(st["languages"], ["bn", "kn"])
        self.assertEqual(set(st["by_language"]), {"bn"})
        self.assertEqual(st["by_language"]["bn"]["kept"], 4)

    def test_TC433_a_bad_language_gets_a_422_and_starts_nothing(self):
        r = self.client.post("/api/ingest/bulk/background?languages=bn,zz")
        self.assertEqual(r.status_code, 422)
        self.assertIn("zz", r.json()["detail"])
        self.assertEqual(self.client.get("/api/ingest/status").json()["state"], "idle")

    def test_TC434_the_language_list_endpoint_describes_every_language(self):
        coverage = {"bn": {"last": 5.0, "count": 7}}
        with mock.patch.object(self.main, "_language_coverage", return_value=coverage):
            data = self.client.get("/api/ingest/languages").json()
        self.assertEqual([l["code"] for l in data["languages"]], list(PULL_ORDER))
        by = {l["code"]: l for l in data["languages"]}
        self.assertEqual(by["bn"]["claims"], 7)
        self.assertTrue(by["te"]["core"])
        self.assertFalse(by["bn"]["core"])
        self.assertEqual(by["bn"]["name"], "Bengali")
        self.assertEqual(len(data["auto_next"]), data["group_size"])
        self.assertNotIn("bn", data["auto_next"])        # covered recently, so not next
        self.assertEqual(set(EXTRA_LANGUAGES) | set(CORE_LANGUAGES), set(by))


if __name__ == "__main__":
    unittest.main(verbosity=2)
