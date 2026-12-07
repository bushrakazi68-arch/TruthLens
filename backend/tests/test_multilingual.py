"""
Tests for Telugu / Hindi / Marathi support in ingestion and the pipeline.

Offline: no network, Neo4j or LLM. Feed downloads, the model and the database
are replaced with stand-ins, so these check the decisions the code makes
(language tagging, ranking of non-English posts, fault isolation across feeds,
English claims) and not the availability of any publisher.

Run from backend/:

    python -m unittest tests.test_multilingual -v
"""

import os
import sys
import unittest
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

import translate                                              # noqa: E402
from agents import claim_detector                             # noqa: E402
from ingestion import ingestion_manager as im                 # noqa: E402
from ingestion import rss_ingestion as rss                    # noqa: E402
from language import detect_language                          # noqa: E402
from text_utils import normalize_text                         # noqa: E402
from workflow import graph as wf                              # noqa: E402

TELUGU_HOAX = "వైరల్ వీడియో: ఈ అద్భుత చికిత్స క్యాన్సర్‌ను నయం చేస్తుంది, వెంటనే షేర్ చేయండి"
TELUGU_NEUTRAL = "హైదరాబాద్‌లో రేపు మెట్రో సేవలు యథావిధిగా కొనసాగుతాయి"
HINDI_HOAX = "वायरल वीडियो: सरकार सच्चाई छिपा रही है, तुरंत शेयर करें"
HINDI_NEUTRAL = "दिल्ली में कल मौसम साफ रहने का अनुमान है"
MARATHI_HOAX = "व्हायरल मेसेज: हा चमत्कारिक उपाय सत्य आहे, शेअर करा"
ENGLISH = "City council approves new budget for road maintenance next quarter"


# --------------------------------------------------------------------------
# Language detection
# --------------------------------------------------------------------------
class TestDetectLanguage(unittest.TestCase):
    def test_TC110_telugu_script_is_telugu(self):
        self.assertEqual(detect_language(TELUGU_HOAX), "te")

    def test_TC111_devanagari_is_hindi_by_default(self):
        self.assertEqual(detect_language(HINDI_HOAX), "hi")

    def test_TC112_a_marathi_hint_breaks_the_devanagari_tie(self):
        self.assertEqual(detect_language(MARATHI_HOAX, hint="mr"), "mr")

    def test_TC113_english_is_english(self):
        self.assertEqual(detect_language(ENGLISH), "en")

    def test_TC114_the_hint_never_overrides_the_script(self):
        self.assertEqual(detect_language(ENGLISH, hint="mr"), "en")
        self.assertEqual(detect_language(TELUGU_HOAX, hint="mr"), "te")

    def test_TC115_a_telugu_headline_with_latin_words_is_still_telugu(self):
        mixed = "COVID-19 వ్యాక్సిన్ గురించి WHO హెచ్చరిక జారీ చేసింది"
        self.assertEqual(detect_language(mixed), "te")

    def test_TC116_one_stray_indic_character_does_not_flip_an_english_post(self):
        self.assertEqual(detect_language("Visit our store ॐ today for great prices and offers"), "en")

    def test_TC117_empty_and_symbol_only_input_is_english_and_safe(self):
        for text in ("", None, "   ", "12345 !!! ???"):
            self.assertEqual(detect_language(text), "en")


# --------------------------------------------------------------------------
# Ranking: non-English posts must be able to win a place in the top-N
# --------------------------------------------------------------------------
class TestIndicSuspicionRanking(unittest.TestCase):
    def test_TC118_telugu_hoax_outranks_neutral_telugu(self):
        self.assertGreater(im._suspicion_score(TELUGU_HOAX), im._suspicion_score(TELUGU_NEUTRAL))
        self.assertEqual(im._suspicion_score(TELUGU_NEUTRAL), 0.0)

    def test_TC119_hindi_and_marathi_hoaxes_score_above_zero(self):
        self.assertGreater(im._suspicion_score(HINDI_HOAX), 0.0)
        self.assertGreater(im._suspicion_score(MARATHI_HOAX), 0.0)
        self.assertEqual(im._suspicion_score(HINDI_NEUTRAL), 0.0)

    def test_TC120_scores_stay_within_bounds(self):
        for text in (TELUGU_HOAX, HINDI_HOAX, MARATHI_HOAX):
            self.assertTrue(0.0 <= im._suspicion_score(text) <= 1.0)

    def test_TC121_english_scoring_is_unchanged(self):
        self.assertEqual(im._suspicion_score(ENGLISH), 0.0)
        self.assertGreaterEqual(im._suspicion_score("Miracle cure: they don't want you to know"), 0.5)

    def test_TC122_a_telugu_hoax_survives_the_top_n_cut_against_english_filler(self):
        im._seen_hashes.clear()
        filler = [{"text": f"Local news item number {i} about roads", "platform": "rss",
                   "source": "x", "url": f"http://x/{i}"} for i in range(8)]
        telugu = [{"text": TELUGU_HOAX, "platform": "rss", "source": "Sakshi", "url": "http://x/te"}]
        with mock.patch.object(im, "fetch_news_articles", return_value=filler), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=telugu):
            posts = im.fetch_all_posts(max_total=3)
        self.assertIn(TELUGU_HOAX, [p["text"] for p in posts])

    def test_TC123_posts_are_tagged_with_their_language_and_the_hint_is_consumed(self):
        im._seen_hashes.clear()
        feed = [
            {"text": TELUGU_HOAX, "platform": "rss", "source": "Sakshi", "url": "http://x/1"},
            {"text": MARATHI_HOAX, "platform": "rss", "source": "Loksatta", "url": "http://x/2",
             "language_hint": "mr"},
            {"text": HINDI_HOAX, "platform": "rss", "source": "Aaj Tak", "url": "http://x/3"},
            {"text": ENGLISH, "platform": "rss", "source": "BBC", "url": "http://x/4"},
        ]
        with mock.patch.object(im, "fetch_news_articles", return_value=[]), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=feed):
            posts = im.fetch_all_posts(max_total=0)
        by_source = {p["source"]: p for p in posts}
        self.assertEqual(by_source["Sakshi"]["language"], "te")
        self.assertEqual(by_source["Loksatta"]["language"], "mr")
        self.assertEqual(by_source["Aaj Tak"]["language"], "hi")
        self.assertEqual(by_source["BBC"]["language"], "en")
        self.assertTrue(all("language_hint" not in p for p in posts))

    def test_TC124_a_manually_submitted_telugu_post_is_tagged(self):
        self.assertEqual(im.fetch_single_post(TELUGU_HOAX)["language"], "te")
        self.assertEqual(im.fetch_single_post(ENGLISH)["language"], "en")


# --------------------------------------------------------------------------
# Batch selection: reserved slots per language
# --------------------------------------------------------------------------
def _ranked(counts, english=20):
    """English posts score 0.9 down; regional posts score far lower - the real
    situation that left Telugu out of every pull."""
    posts = [{"text": f"en {i}", "language": "en", "suspicion_score": 0.9 - i * 0.01}
             for i in range(english)]
    for lang, n in counts.items():
        posts += [{"text": f"{lang} {i}", "language": lang, "suspicion_score": 0.2 - i * 0.01}
                  for i in range(n)]
    return sorted(posts, key=lambda p: p["suspicion_score"], reverse=True)


def _mix(posts):
    out = {}
    for p in posts:
        out[p["language"]] = out.get(p["language"], 0) + 1
    return out


class TestLanguageQuota(unittest.TestCase):
    def setUp(self):
        quota = mock.patch.object(im, "LANGUAGE_QUOTA", {"te": 3, "hi": 2, "mr": 1})
        quota.start()
        self.addCleanup(quota.stop)

    def test_TC150_pure_ranking_would_pick_no_regional_post(self):
        ranked = _ranked({"te": 8, "hi": 8, "mr": 8})
        self.assertEqual(_mix(ranked[:10]), {"en": 10})        # the bug being fixed

    def test_TC151_reserved_slots_give_each_language_its_share(self):
        chosen = im._select_posts(_ranked({"te": 8, "hi": 8, "mr": 8}), 10)
        self.assertEqual(_mix(chosen), {"en": 4, "te": 3, "hi": 2, "mr": 1})

    def test_TC152_the_batch_size_is_exact_and_has_no_duplicates(self):
        chosen = im._select_posts(_ranked({"te": 8, "hi": 8, "mr": 8}), 10)
        self.assertEqual(len(chosen), 10)
        self.assertEqual(len({p["text"] for p in chosen}), 10)

    def test_TC153_the_best_scoring_post_of_each_language_is_the_one_reserved(self):
        chosen = [p["text"] for p in im._select_posts(_ranked({"te": 8}), 10)]
        for name in ("te 0", "te 1", "te 2"):
            self.assertIn(name, chosen)
        self.assertNotIn("te 3", chosen)

    def test_TC154_a_language_with_no_posts_does_not_waste_its_slots(self):
        chosen = im._select_posts(_ranked({"te": 8}), 10)
        self.assertEqual(_mix(chosen), {"en": 7, "te": 3})

    def test_TC155_a_language_with_fewer_posts_than_its_quota_gives_what_it_has(self):
        chosen = im._select_posts(_ranked({"te": 1}), 10)
        self.assertEqual(_mix(chosen), {"en": 9, "te": 1})

    def test_TC156_reserved_slots_never_take_more_than_60_percent_of_a_small_batch(self):
        chosen = im._select_posts(_ranked({"te": 8, "hi": 8, "mr": 8}), 5)
        self.assertEqual(len(chosen), 5)
        regional = sum(1 for p in chosen if p["language"] != "en")
        self.assertLessEqual(regional, 3)
        self.assertGreaterEqual(_mix(chosen).get("en", 0), 2)

    def test_TC157_telugu_is_served_first_when_the_batch_is_small(self):
        # 60% of 3 allows one reserved slot, and it goes to Telugu.
        chosen = im._select_posts(_ranked({"te": 8, "hi": 8, "mr": 8}), 3)
        self.assertEqual([p["language"] for p in chosen if p["language"] != "en"], ["te"])
        # 60% of 5 allows three: Telugu, Hindi, Marathi in that order.
        chosen = im._select_posts(_ranked({"te": 8, "hi": 8, "mr": 8}), 5)
        self.assertEqual(sorted(p["language"] for p in chosen if p["language"] != "en"),
                         ["hi", "mr", "te"])

    def test_TC158_the_result_is_ordered_best_score_first(self):
        chosen = im._select_posts(_ranked({"te": 8, "hi": 8}), 10)
        scores = [p["suspicion_score"] for p in chosen]
        self.assertEqual(scores, sorted(scores, reverse=True))

    def test_TC159_an_empty_quota_switches_the_reservation_off(self):
        with mock.patch.object(im, "LANGUAGE_QUOTA", {}):
            chosen = im._select_posts(_ranked({"te": 8, "hi": 8}), 10)
        self.assertEqual(_mix(chosen), {"en": 10})

    def test_TC160_quota_setting_parses_and_ignores_junk(self):
        self.assertEqual(im._parse_quota("te=3,hi=2,mr=1"), {"te": 3, "hi": 2, "mr": 1})
        self.assertEqual(im._parse_quota("te=5, xx=9, hi=abc, mr"), {"te": 5})
        self.assertEqual(im._parse_quota(""), {})
        self.assertEqual(im._parse_quota(None), {})

    def test_TC161_fetch_all_posts_applies_the_quota_end_to_end(self):
        im._seen_hashes.clear()
        news = [{"text": f"Cancer cure conspiracy hoax number {i}", "platform": "newsapi",
                 "source": "x", "url": f"http://x/{i}"} for i in range(12)]
        rss_posts = [{"text": f"{TELUGU_NEUTRAL} {i}", "platform": "rss", "source": "Sakshi",
                      "url": f"http://t/{i}"} for i in range(5)]
        with mock.patch.object(im, "fetch_news_articles", return_value=news), \
             mock.patch.object(im, "fetch_youtube_videos", return_value=[]), \
             mock.patch.object(im, "fetch_rss_articles", return_value=rss_posts):
            posts = im.fetch_all_posts(max_total=10)
        self.assertEqual(len(posts), 10)
        self.assertEqual(sum(1 for p in posts if p["language"] == "te"), 3)


# --------------------------------------------------------------------------
# RSS: Telugu feeds present, fetched in parallel, one bad feed harms nothing
# --------------------------------------------------------------------------
RSS_XML = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>t</title>
<item><title>{title}</title><link>http://example.test/{n}</link>
<description>{summary}</description><pubDate>Tue, 01 Sep 2026 00:00:00 +0000</pubDate></item>
<item><title>second {n}</title><link>http://example.test/{n}b</link></item>
</channel></rss>"""


class TestRssFeeds(unittest.TestCase):
    def test_TC125_telugu_and_hindi_feeds_are_configured(self):
        for name in ("Sakshi", "TV9 Telugu", "NTV Telugu", "10TV", "BBC Telugu",
                     "Newsmeter Telugu", "Aaj Tak", "Dainik Bhaskar"):
            self.assertIn(name, rss.RSS_FEEDS)

    def test_TC162_dead_feeds_are_not_configured(self):
        for name in ("Maharashtra Times", "BOOM Live"):      # both return 404 today
            self.assertNotIn(name, rss.RSS_FEEDS)

    def test_TC163_every_language_hint_names_a_configured_feed(self):
        for name in rss.FEED_LANGUAGE_HINT:
            self.assertIn(name, rss.RSS_FEEDS)

    def test_TC164_the_user_agent_is_the_one_verified_against_blocking_publishers(self):
        self.assertEqual(rss._USER_AGENT, "Mozilla/5.0 (compatible; TruthLens/1.0)")

    def test_TC126_no_duplicate_feed_urls(self):
        urls = list(rss.RSS_FEEDS.values())
        self.assertEqual(len(urls), len(set(urls)))

    def test_TC127_every_feed_url_is_https_or_http(self):
        for url in rss.RSS_FEEDS.values():
            self.assertRegex(url, r"^https?://")

    def test_TC128_a_failing_feed_is_isolated(self):
        def fake_download(url):
            if "sakshi" in url:
                raise TimeoutError("stalled publisher")
            return RSS_XML.format(title=f"headline from {url}", summary="s", n=abs(hash(url)) % 1000).encode()

        with mock.patch.object(rss, "_download", side_effect=fake_download), \
             mock.patch("builtins.print"):
            posts = rss.fetch_rss_articles(max_per_feed=1)

        sources = {p["source"] for p in posts}
        self.assertNotIn("Sakshi", sources)
        self.assertIn("TV9 Telugu", sources)
        self.assertEqual(len(sources), len(rss.RSS_FEEDS) - 1)

    def test_TC129_max_per_feed_is_respected(self):
        xml = RSS_XML.format(title="one", summary="s", n=1).encode()
        with mock.patch.object(rss, "_download", return_value=xml), mock.patch("builtins.print"):
            posts = rss.fetch_rss_articles(max_per_feed=1)
        self.assertEqual(len(posts), len(rss.RSS_FEEDS))

    def test_TC130_marathi_feeds_carry_a_language_hint_and_others_do_not(self):
        xml = RSS_XML.format(title="शीर्षक", summary="s", n=1).encode()
        with mock.patch.object(rss, "_download", return_value=xml), mock.patch("builtins.print"):
            posts = rss.fetch_rss_articles(max_per_feed=1)
        hints = {p["source"]: p.get("language_hint") for p in posts}
        self.assertEqual(hints["TV9 Marathi"], "mr")
        self.assertEqual(hints["BBC Marathi"], "mr")
        self.assertIsNone(hints["Aaj Tak"])
        self.assertIsNone(hints["Sakshi"])

    def test_TC131_garbage_instead_of_xml_yields_no_posts_not_a_crash(self):
        with mock.patch.object(rss, "_download", return_value=b"<html>blocked</html>"), \
             mock.patch("builtins.print"):
            self.assertEqual(rss.fetch_rss_articles(max_per_feed=3), [])

    def _posts_for(self, title, summary):
        xml = RSS_XML.format(title=title, summary=summary, n=1).encode("utf-8")
        with mock.patch.object(rss, "_download", return_value=xml), mock.patch("builtins.print"):
            return rss._fetch_one("Sakshi", "http://x/feed", 1)

    def test_TC146_html_tags_are_stripped_from_summaries(self):
        # Real Sakshi/Factly feeds ship summaries like this one.
        summary = "&lt;p&gt;Some &lt;span&gt;detail&lt;/span&gt; here&lt;/p&gt;"
        text = self._posts_for("Headline", summary)[0]["text"]
        self.assertNotIn("<", text)
        self.assertNotIn(">", text)
        self.assertIn("Some detail here", text)

    def test_TC147_a_summary_that_only_repeats_the_headline_is_dropped(self):
        text = self._posts_for("12న లోక్‌ అదాలత్‌", "&lt;span&gt;12న లోక్‌ అదాలత్‌&lt;/span&gt;")[0]["text"]
        self.assertEqual(text, "12న లోక్‌ అదాలత్‌")

    def test_TC148_html_entities_are_decoded_in_titles(self):
        text = self._posts_for("Khawaja Asif &amp;#039;heavy price&amp;#039; remark", "")[0]["text"]
        self.assertIn("'heavy price'", text)
        self.assertNotIn("&#039;", text)

    def test_TC149_a_real_summary_is_kept_after_the_headline(self):
        text = self._posts_for("Headline", "A different sentence with more detail.")[0]["text"]
        self.assertEqual(text, "Headline. A different sentence with more detail.")

    def test_TC132_telugu_titles_survive_parsing_intact(self):
        xml = RSS_XML.format(title=TELUGU_HOAX, summary="", n=1).encode("utf-8")
        with mock.patch.object(rss, "_download", return_value=xml), mock.patch("builtins.print"):
            posts = rss.fetch_rss_articles(max_per_feed=1)
        self.assertTrue(any(TELUGU_HOAX in p["text"] for p in posts))


# --------------------------------------------------------------------------
# Text handling
# --------------------------------------------------------------------------
class TestTeluguText(unittest.TestCase):
    def test_TC133_telugu_characters_are_preserved(self):
        self.assertEqual(normalize_text(TELUGU_NEUTRAL), TELUGU_NEUTRAL)

    def test_TC134_zero_width_non_joiner_is_kept_in_telugu(self):
        # Sakshi headlines carry U+200C inside words; stripping it changes the
        # rendering, so it must survive for Telugu text just as for Devanagari.
        word = "డిజిటల్‌ జర్నలిస్టుల"
        self.assertIn("‌", normalize_text(word))

    def test_TC135_zero_width_characters_are_still_stripped_from_latin_text(self):
        self.assertNotIn("‌", normalize_text("hello‌world"))


# --------------------------------------------------------------------------
# Detector, pipeline and translation
# --------------------------------------------------------------------------
MODEL_REPLY = (
    "MISINFORMATION: true\nCONFIDENCE: 0.9\nSEVERITY: 8\n"
    "CLAIM: A herbal drink cures cancer\nRATIONALE: fake cure\nHARM: delays treatment\n"
    "TECHNIQUES: false urgency\nKEYWORDS: అద్భుత చికిత్స\nCATEGORY: public_health"
)


class TestDetectorLanguageHandling(unittest.TestCase):
    def test_TC136_prompt_demands_english_output_but_original_keywords(self):
        with mock.patch.object(claim_detector, "complete", return_value=MODEL_REPLY) as c:
            claim_detector.detect_claim(TELUGU_HOAX)
        prompt = c.call_args.args[0]
        self.assertIn("Telugu", prompt)
        self.assertIn("EVERY field below in English", prompt)
        self.assertIn(TELUGU_HOAX, prompt)

    def test_TC137_the_english_claim_is_returned_and_keywords_keep_their_script(self):
        with mock.patch.object(claim_detector, "complete", return_value=MODEL_REPLY):
            r = claim_detector.detect_claim(TELUGU_HOAX)
        self.assertEqual(r.claim, "A herbal drink cures cancer")
        self.assertEqual(r.keywords, ["అద్భుత చికిత్స"])


class TestLanguageInPipeline(unittest.TestCase):
    def _run(self, state):
        det = claim_detector.DetectionResult(
            claim="A herbal drink cures cancer", confidence=0.9, is_misinformation=True,
            severity=6, status="pending", rationale="r", techniques=[], keywords=[],
            harm="h", category="public_health")
        upsert = mock.Mock()
        patches = dict(
            detect_claim=mock.Mock(return_value=det),
            resolve_claim=mock.Mock(return_value=(det.claim, True, 0.0)),
            create_claim_node=mock.Mock(), upsert_claim=upsert, add_claim_alias=mock.Mock(),
            create_audit_event=mock.Mock(),
            trace_origin=mock.Mock(side_effect=RuntimeError("stop after detect")),
        )
        with mock.patch.multiple(wf, **patches):
            try:
                wf.misinformation_graph.invoke(state)
            except RuntimeError:
                pass          # the test only needs the detector's stored fields
        return upsert.call_args_list[0].args[1]

    def test_TC138_language_is_stored_on_the_claim_with_the_original_post(self):
        fields = self._run({"text": TELUGU_HOAX, "platform": "rss", "language": "te"})
        self.assertEqual(fields["language"], "te")
        self.assertEqual(fields["original_text"], TELUGU_HOAX)       # original wording kept
        self.assertEqual(fields["claim"], "A herbal drink cures cancer")  # English canonical

    def test_TC139_language_is_detected_when_the_caller_did_not_supply_it(self):
        fields = self._run({"text": TELUGU_HOAX, "platform": "manual"})
        self.assertEqual(fields["language"], "te")

    def test_TC140_english_posts_are_tagged_english(self):
        fields = self._run({"text": ENGLISH, "platform": "rss"})
        self.assertEqual(fields["language"], "en")


class TestTeluguTranslation(unittest.TestCase):
    def setUp(self):
        translate._cache.clear()

    def test_TC141_telugu_is_an_accepted_target(self):
        self.assertIn("te", translate.LANGUAGE_NAMES)

    def test_TC142_the_prompt_names_telugu_and_the_result_is_returned(self):
        with mock.patch.object(translate, "complete", return_value="అనువాదం") as c:
            out = translate.translate_text("The claim is false.", "te")
        self.assertEqual(out, "అనువాదం")
        self.assertIn("Telugu", c.call_args.args[0])

    def test_TC143_a_failed_translation_returns_the_original_text(self):
        with mock.patch.object(translate, "complete", return_value=""):
            self.assertEqual(translate.translate_text("The claim is false.", "te"),
                             "The claim is false.")

    def test_TC144_english_target_needs_no_model_call(self):
        with mock.patch.object(translate, "complete") as c:
            self.assertEqual(translate.translate_text("hello", "en"), "hello")
        c.assert_not_called()

    def test_TC145_the_translate_endpoint_accepts_telugu(self):
        import main
        from fastapi.testclient import TestClient
        client = TestClient(main.app)
        with mock.patch.object(translate, "complete", return_value="అనువాదం"):
            r = client.post("/api/translate", json={"target": "te", "fields": {"a": "The claim is false."}})
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["translated"])
        self.assertEqual(body["fields"]["a"], "అనువాదం")


if __name__ == "__main__":
    unittest.main(verbosity=2)
