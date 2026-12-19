"""
Tests for live evidence: fetching fresh evidence for a claim in any of the four
languages, ranking it, storing it, and using it in the counter-narrative.

Offline: no network, no Neo4j, and the real vector database is never written to.
Run from backend/:

    python -m unittest tests.test_evidence -v
"""

import os
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from agents import narrative_drafter                      # noqa: E402
from ingestion import evidence_fetcher as ef              # noqa: E402
from storage import vector_store                          # noqa: E402
from workflow import graph as wf                          # noqa: E402

HI_CLAIM = "पीएम मोदी को दो का पहाड़ा सुनाने की चुनौती देते राहुल गांधी का AI एडिटेड वीडियो वायरल"
HI_MATCH = "Vishvas News Hindi: Fact Check: राहुल गांधी ने पीएम मोदी को नहीं दी दो का पहाड़ा सुनाने की चुनौती, वीडियो AI से बना"
HI_OTHER = "Vishvas News Hindi: Fact Check: विराट कोहली और रोहित शर्मा रिंकू सिंह की शादी में नहीं पहुंचे"
TE_NEWS = "TV9 Telugu: తెలంగాణలో నిపా వైరస్ అలర్ట్: 428 మంది కాంటాక్ట్స్ గుర్తింపు"


def cand(text, publisher="Pub", kind=ef.KIND_FACT_CHECK, language="hi", url=None, origin="rss"):
    return {"text": text, "publisher": publisher, "kind": kind, "language": language,
            "url": url if url is not None else "https://x.test/" + str(abs(hash(text)) % 10**8),
            "published": "2026-12-09", "origin": origin}


class TestKeywords(unittest.TestCase):
    def test_TC272_english_stopwords_and_generic_words_are_dropped_and_plurals_stemmed(self):
        kw = ef.keywords("The viral video says that vaccines cause cancer")
        self.assertIn("vaccine", kw)
        self.assertIn("cancer", kw)
        self.assertNotIn("the", kw)
        self.assertNotIn("video", kw)
        self.assertNotIn("viral", kw)

    def test_TC273_hindi_words_keep_their_vowel_signs_and_the_danda_is_not_a_word(self):
        kw = ef.keywords("राहुल गांधी का वीडियो। पहाड़ा")
        self.assertIn("राहुल", kw)
        self.assertIn("गांधी", kw)
        self.assertNotIn("।", kw)
        self.assertNotIn("का", kw)           # a two-letter function word

    def test_TC274_a_telugu_noun_matches_itself_with_a_case_ending(self):
        a = ef.keywords("తెలంగాణలో వైరస్")
        b = ef.keywords("తెలంగాణ వైరస్")
        self.assertTrue(a & b)

    def test_TC275_empty_and_none_are_safe(self):
        self.assertEqual(ef.keywords(""), set())
        self.assertEqual(ef.keywords(None), set())


class TestRankingAndSelection(unittest.TestCase):
    def test_TC276_the_same_story_outranks_a_different_story_about_the_same_people(self):
        ranked = ef.rank_candidates(set(), ef.keywords(HI_CLAIM), [cand(HI_OTHER), cand(HI_MATCH)])
        self.assertEqual(ranked[0]["text"], HI_MATCH)
        self.assertGreater(ranked[0]["coverage"], ranked[1]["coverage"])

    def test_TC277_a_hindi_claim_is_matched_on_its_original_wording_not_the_english(self):
        chosen = ef.select_evidence("Rahul Gandhi AI video", HI_CLAIM, [cand(HI_MATCH), cand(TE_NEWS, language="te")])
        self.assertEqual([c["text"] for c in chosen], [HI_MATCH])

    def test_TC278_an_english_claim_matches_english_evidence(self):
        en = cand("Snopes: Hot lemon water does not cure cancer, doctors say", language="en")
        other = cand("Snopes: Was the ballroom designed without bathrooms", language="en")
        chosen = ef.select_evidence("Hot lemon water cures cancer", "Hot lemon water cures cancer", [other, en])
        self.assertEqual([c["text"] for c in chosen], [en["text"]])

    def test_TC279_unrelated_candidates_are_not_evidence(self):
        self.assertEqual(ef.select_evidence("Aliens built a Mars colony", "", [cand(HI_MATCH, language="en")]), [])

    def test_TC280_the_post_that_carried_the_claim_is_not_evidence_against_itself(self):
        c = cand(HI_MATCH, url="https://origin.test/post")
        self.assertEqual(ef.select_evidence("x", HI_CLAIM, [c], exclude_urls={"https://origin.test/post"}), [])
        self.assertEqual(len(ef.select_evidence("x", HI_CLAIM, [c], exclude_urls={""})), 1)

    def test_TC281_ordinary_news_is_never_a_candidate_whatever_the_language(self):
        from ingestion import rss_ingestion
        news = {"BBC News", "Times of India", "NDTV", "Al Jazeera", "The Guardian", "NPR", "BBC Hindi",
                "NDTV India", "Amar Ujala", "Dainik Bhaskar", "Aaj Tak", "BBC Telugu", "Sakshi", "TV9 Telugu",
                "NTV Telugu", "10TV", "Namasthe Telangana", "Oneindia Telugu", "BBC Marathi", "TV9 Marathi",
                "ABP Majha", "Saam TV", "Maharashtra Desha"}
        for lang in ("en", "hi", "mr", "te", "xx"):
            names = set(ef._feeds_for(lang))
            self.assertFalse(names & news, (lang, names & news))
            self.assertTrue(names <= set(rss_ingestion.RSS_FEEDS))

    def test_TC282_the_same_article_is_returned_once_and_the_limit_is_respected(self):
        same = [cand(HI_MATCH, url="https://a.test/1"), cand(HI_MATCH, url="https://a.test/1")]
        self.assertEqual(len(ef.select_evidence("x", HI_CLAIM, same)), 1)
        many = [cand(HI_MATCH + str(i), url=f"https://a.test/{i}") for i in range(10)]
        self.assertEqual(len(ef.select_evidence("x", HI_CLAIM, many, limit=3)), 3)

    def test_TC283_a_very_short_claim_needs_only_two_shared_words(self):
        c = cand("Snopes: Hot water cure for cancer is a myth", language="en")
        self.assertEqual(len(ef.select_evidence("Hot water cures cancer", "", [c])), 1)


class TestFeeds(unittest.TestCase):
    def setUp(self):
        ef.clear_feed_cache()

    def test_TC284_a_telugu_claim_uses_telugu_fact_checkers_then_english_ones(self):
        names = ef._feeds_for("te")
        self.assertEqual(names[0], "Newsmeter Telugu")
        self.assertIn("Snopes", names)
        self.assertNotIn("BOOM Hindi", names)
        self.assertEqual(len(names), len(set(names)))

    def test_TC285_an_unknown_language_falls_back_to_english_feeds(self):
        self.assertEqual(ef._feeds_for("xx"), ef._feeds_for("en"))

    def test_TC286_every_configured_feed_name_exists(self):
        from ingestion import rss_ingestion
        for names in ef.FACT_CHECK_FEEDS.values():
            for n in names:
                self.assertIn(n, rss_ingestion.RSS_FEEDS, n)

    def test_TC287_a_feed_is_read_once_per_cache_window(self):
        with mock.patch.object(ef.rss_ingestion, "_fetch_one", return_value=[{"text": "t"}]) as fetch:
            ef._feed_entries("Snopes")
            ef._feed_entries("Snopes")
        self.assertEqual(fetch.call_count, 1)

    def test_TC288_an_empty_feed_is_retried_soon_not_cached_for_the_full_window(self):
        with mock.patch.object(ef.rss_ingestion, "_fetch_one", return_value=[]) as fetch:
            ef._feed_entries("Snopes")
            with mock.patch.object(ef.time, "monotonic", return_value=ef.time.monotonic() + 120):
                ef._feed_entries("Snopes")
        self.assertEqual(fetch.call_count, 2)

    def test_TC289_an_unknown_feed_name_yields_nothing(self):
        self.assertEqual(ef._feed_entries("No Such Feed"), [])


class TestNoNewsApi(unittest.TestCase):
    def test_TC290_newsapi_is_not_an_evidence_source(self):
        # NewsAPI feeds the (unvetted) claims side only.
        self.assertFalse(hasattr(ef, "newsapi_candidates"))
        self.assertNotIn("newsapi", ef.status())

class TestFactCheckApi(unittest.TestCase):
    PAYLOAD = {"claims": [{
        "text": "Hot water cures cancer",
        "claimReview": [{"publisher": {"name": "Factly"}, "url": "https://factly.test/1",
                         "title": "No, hot water does not cure cancer", "textualRating": "False",
                         "reviewDate": "2026-12-01T00:00:00Z", "languageCode": "en"}],
    }]}

    def test_TC296_a_response_is_parsed_into_fact_check_candidates(self):
        out = ef.parse_factcheck_response(self.PAYLOAD, "en")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["publisher"], "Factly")
        self.assertEqual(out[0]["kind"], ef.KIND_FACT_CHECK)
        self.assertIn("Rating: False", out[0]["text"])
        self.assertEqual(out[0]["url"], "https://factly.test/1")

    def test_TC297_an_empty_or_malformed_response_is_safe(self):
        self.assertEqual(ef.parse_factcheck_response({}, "en"), [])
        self.assertEqual(ef.parse_factcheck_response({"claims": [{"claimReview": None}]}, "en"), [])

    def test_TC298_without_a_key_it_does_nothing(self):
        with mock.patch.dict(os.environ, {"GOOGLE_FACT_CHECK_API_KEY": ""}), \
             mock.patch.object(ef.urllib.request, "urlopen") as opened:
            self.assertEqual(ef.factcheck_api_candidates("c", "o", "te"), [])
        opened.assert_not_called()

    def test_TC299_a_telugu_claim_is_searched_in_english_and_in_telugu(self):
        import io, json
        def reply(*_a, **_k):
            opened = mock.MagicMock()
            opened.__enter__.return_value = io.BytesIO(json.dumps({"claims": []}).encode())
            return opened
        with mock.patch.dict(os.environ, {"GOOGLE_FACT_CHECK_API_KEY": "k"}),              mock.patch.object(ef.urllib.request, "urlopen", side_effect=reply) as call:
            ef.factcheck_api_candidates("claim", "తెలుగు పోస్ట్", "te")
        urls = [c.args[0] for c in call.call_args_list]
        self.assertEqual(len(urls), 2)
        self.assertIn("languageCode=en", urls[0])
        self.assertIn("languageCode=te", urls[1])

    def test_TC300_a_failing_request_is_swallowed(self):
        with mock.patch.dict(os.environ, {"GOOGLE_FACT_CHECK_API_KEY": "k"}), \
             mock.patch.object(ef.urllib.request, "urlopen", side_effect=OSError("down")):
            self.assertEqual(ef.factcheck_api_candidates("c", "", "en"), [])


class TestFactCheckQueries(unittest.TestCase):
    def test_TC376_a_post_becomes_a_clean_search_query(self):
        raw = "मोदी जी को दो का पहाड़ा भी नहीं आता #rahulgandhi #modi @someone https://t.co/abc  www.x.com/y"
        self.assertEqual(ef.search_text(raw), "मोदी जी को दो का पहाड़ा भी नहीं आता")
        self.assertEqual(ef.search_text(""), "")
        self.assertEqual(ef.search_text("#only #tags"), "")

    def test_TC377_a_long_post_is_cut_at_a_word_not_in_the_middle_of_one(self):
        out = ef.search_text("word " * 100, limit=22)
        self.assertLessEqual(len(out), 22)
        self.assertTrue(out.endswith("word") and "wor " not in out)
        self.assertEqual(ef.search_text("x" * 300, limit=50), "x" * 50)        # no space to cut at

    def test_TC378_queries_sent_to_google_carry_no_hashtags_and_no_age_limit(self):
        import io, json
        def reply(*_a, **_k):
            opened = mock.MagicMock()
            opened.__enter__.return_value = io.BytesIO(json.dumps({"claims": []}).encode())
            return opened
        with mock.patch.dict(os.environ, {"GOOGLE_FACT_CHECK_API_KEY": "k"}),              mock.patch.object(ef.urllib.request, "urlopen", side_effect=reply) as call:
            ef.factcheck_api_candidates("Modi video #viral", "मोदी पहाड़ा #rahulgandhi", "hi")
        urls = [c.args[0] for c in call.call_args_list]
        self.assertEqual(len(urls), 2)
        for u in urls:
            self.assertNotIn("%23", u)                       # '#'
            self.assertNotIn("maxAgeDays", u)
        self.assertIn("query=Modi+video", urls[0])

    def test_TC379_a_google_result_needs_only_a_little_word_overlap_but_other_sources_still_need_more(self):
        # The detector wrote "number two" for a Hindi "2 times table", so the English fact-check shares
        # only two words with the claim. Google matched it; the drafter has the final say.
        text = "Factly: Video Of Rahul Gandhi Asking Modi To Recite Two's Table Is AI Manipulated"
        claim = "Modi cannot count past the number two and has no idea about arithmetic or school lessons"
        api = cand(text, language="en", origin="factcheck_api")
        rss = cand(text, language="en", origin="rss")
        self.assertEqual(len(ef.select_evidence(claim, "", [api])), 1)
        self.assertEqual(len(ef.select_evidence(claim, "", [rss])), 0)
        unrelated = cand("Snopes: Does hot water cure cancer? No.", language="en", origin="factcheck_api")
        self.assertEqual(ef.select_evidence(claim, "", [unrelated]), [])


class TestGather(unittest.TestCase):
    def _sources(self, rss=None, fc=None):
        return mock.patch.multiple(
            ef,
            rss_candidates=mock.Mock(side_effect=rss if isinstance(rss, Exception) else None,
                                     return_value=[] if rss is None or isinstance(rss, Exception) else rss),
            factcheck_api_candidates=mock.Mock(return_value=fc or []),
        )

    def test_TC301_gathering_finds_evidence_with_its_details_but_writes_nothing(self):
        with self._sources(rss=[cand(HI_MATCH, publisher="Vishvas News Hindi", url="https://v.test/1")]), \
             mock.patch.object(vector_store, "add_document") as add:
            r = ef.gather_live_evidence("Rahul Gandhi AI video", HI_CLAIM, "hi")
        self.assertEqual(len(r.docs), 1)
        self.assertEqual(r.counts, {"rss": 1})
        self.assertTrue(r.docs[0]["id"].startswith("live-"))
        self.assertTrue(r.docs[0]["fetched_at"])
        self.assertTrue(r.docs[0]["text"].startswith("Vishvas News Hindi: "))
        add.assert_not_called()      # only what the narrative uses is stored, by the caller

    def test_TC302_one_failing_source_does_not_stop_the_others(self):
        fc = [cand("Factly: Hot water does not cure cancer, doctors say", language="en",
                   origin="factcheck_api")]
        with self._sources(rss=RuntimeError("feed down"), fc=fc),              mock.patch.object(vector_store, "add_document"):
            r = ef.gather_live_evidence("Hot water cures cancer", "Hot water cures cancer", "en")
        self.assertEqual(r.counts, {"factcheck_api": 1})
        self.assertTrue(any("rss" in e for e in r.errors))

    def test_TC303_storing_reports_failures_instead_of_raising(self):
        doc = {"id": "live-1", "text": "t", "publisher": "P", "url": "u", "language": "hi",
               "published": "", "fetched_at": "2026-12-09T10:00:00Z", "origin": "rss"}
        with mock.patch.object(vector_store, "add_document", side_effect=RuntimeError("chroma down")):
            errors = ef.store_live_evidence([doc, doc])
        self.assertEqual(len(errors), 2)
        self.assertIn("chroma down", errors[0])

    def test_TC304_switched_off_it_fetches_nothing(self):
        with mock.patch.dict(os.environ, {"LIVE_EVIDENCE": "0"}), self._sources(rss=[cand(HI_MATCH)]):
            r = ef.gather_live_evidence("x", HI_CLAIM, "hi")
            called = ef.rss_candidates.called
        self.assertEqual(r.docs, [])
        self.assertFalse(called)

    def test_TC305_stored_evidence_carries_all_its_metadata(self):
        doc = {"id": "live-1", "text": "Vishvas: t", "publisher": "Vishvas News Hindi", "url": "https://v.test/1",
               "language": "hi", "published": "2026-12-09", "fetched_at": "2026-12-09T10:00:00Z", "origin": "rss"}
        with mock.patch.object(vector_store, "add_document") as add:
            self.assertEqual(ef.store_live_evidence([doc], domain="elections_civic"), [])
        kw = add.call_args.kwargs
        self.assertEqual(add.call_args.args[0], "live-1")
        self.assertEqual(kw["source_type"], "live")
        self.assertEqual(kw["url"], "https://v.test/1")
        self.assertEqual(kw["language"], "hi")
        self.assertEqual(kw["domain"], "elections_civic")
        self.assertEqual(kw["fetched_at"], "2026-12-09T10:00:00Z")
        self.assertEqual(kw["origin"], "rss")

    def test_TC338_storing_nothing_does_nothing(self):
        with mock.patch.object(vector_store, "add_document") as add:
            self.assertEqual(ef.store_live_evidence([]), [])
        add.assert_not_called()

    def test_TC306_a_blank_claim_returns_nothing(self):
        self.assertEqual(ef.gather_live_evidence("   ").docs, [])

    def test_TC307_the_same_article_gets_the_same_id_every_time(self):
        a = ef.doc_id(cand("t", url="https://x.test/a"))
        self.assertEqual(a, ef.doc_id(cand("different text", url="https://x.test/a")))
        self.assertNotEqual(a, ef.doc_id(cand("t", url="https://x.test/b")))

    def test_TC308_status_reports_what_is_configured(self):
        with mock.patch.dict(os.environ, {"GOOGLE_FACT_CHECK_API_KEY": ""}):
            s = ef.status()
        self.assertFalse(s["factcheck_api"]["configured"])
        with mock.patch.dict(os.environ, {"GOOGLE_FACT_CHECK_API_KEY": "k"}):
            self.assertTrue(ef.status()["factcheck_api"]["configured"])
        self.assertEqual(set(s["rss_feeds"]),
                         {"en", "hi", "mr", "te", "bn", "ta", "kn", "ml", "gu", "pa", "ur"})


class TestVectorStoreMetadata(unittest.TestCase):
    def test_TC309_a_document_is_stored_with_all_its_metadata_and_overwrites_by_id(self):
        fake = mock.Mock()
        with mock.patch.object(vector_store, "collection", fake):
            vector_store.add_document("live-1", "text", publisher="P", domain="public_health",
                                      source_type="live", url="https://u", language="te",
                                      published="2026-12-09", fetched_at="2026-12-09T10:00:00Z", origin="rss")
        meta = fake.upsert.call_args.kwargs["metadatas"][0]
        self.assertEqual(meta["source_type"], "live")
        self.assertEqual(meta["url"], "https://u")
        self.assertEqual(meta["language"], "te")
        self.assertEqual(meta["origin"], "rss")

    def test_TC310_listing_defaults_old_documents_to_seed_and_puts_newest_live_first(self):
        fake = mock.Mock()
        fake.get.return_value = {
            "ids": ["snopes-1", "live-2", "live-3"],
            "documents": ["old", "a", "b"],
            "metadatas": [{"publisher": "Snopes", "domain": "other"},
                          {"publisher": "X", "source_type": "live", "fetched_at": "2026-12-09T09:00:00Z"},
                          {"publisher": "Y", "source_type": "live", "fetched_at": "2026-12-09T11:00:00Z"}],
        }
        with mock.patch.object(vector_store, "collection", fake):
            docs = vector_store.list_documents()
        self.assertEqual([d["id"] for d in docs], ["live-3", "live-2", "snopes-1"])
        self.assertEqual(docs[-1]["source_type"], "seed")
        self.assertEqual(docs[-1]["url"], "")

    def test_TC311_get_documents_returns_a_map_and_survives_a_failure(self):
        fake = mock.Mock()
        fake.get.return_value = {"ids": ["a"], "documents": ["t"], "metadatas": [{"url": "u"}]}
        with mock.patch.object(vector_store, "collection", fake):
            self.assertEqual(vector_store.get_documents(["a"]), {"a": {"text": "t", "url": "u"}})
            self.assertEqual(vector_store.get_documents([]), {})
        fake.get.side_effect = RuntimeError("x")
        with mock.patch.object(vector_store, "collection", fake):
            self.assertEqual(vector_store.get_documents(["a"]), {})


LIVE = [{"id": "live-1", "text": "Vishvas News Hindi: राहुल गांधी का वीडियो AI से बना", "publisher": "Vishvas News Hindi",
         "url": "https://v.test/1", "language": "hi", "published": "2026-12-09", "kind": "fact_check"}]
NO_VECTOR = {"documents": [[]], "ids": [[]]}


class TestNarrativeWithLiveEvidence(unittest.TestCase):
    def _draft(self, answer, live=LIVE, vector=NO_VECTOR):
        with mock.patch.object(narrative_drafter, "search_documents", return_value=vector), \
             mock.patch.object(narrative_drafter, "get_documents", return_value={}), \
             mock.patch.object(narrative_drafter, "complete", return_value=answer) as llm:
            return narrative_drafter.draft_narrative("Rahul Gandhi AI video", live), llm

    def test_TC312_live_evidence_alone_is_enough_to_draft(self):
        r, llm = self._draft("USED: 1\nThe video was made with AI, per Vishvas News.")
        self.assertEqual(r.status, "drafted")
        self.assertEqual(r.source_ids, ["live-1"])
        self.assertEqual(r.source_meta[0]["url"], "https://v.test/1")
        self.assertEqual(r.source_meta[0]["source_type"], "live")
        self.assertEqual(r.narrative, "The video was made with AI, per Vishvas News.")

    def test_TC313_the_prompt_labels_each_item_and_asks_for_english(self):
        _, llm = self._draft("USED: 1\nx")
        prompt = llm.call_args[0][0]
        self.assertIn("[1] (fact-check, Vishvas News Hindi, hi)", prompt)
        self.assertIn("always write in English", prompt)
        self.assertIn("Use ONLY the following retrieved evidence", prompt)

    def test_TC314_only_the_items_the_model_says_it_used_become_sources(self):
        live = LIVE + [{**LIVE[0], "id": "live-2", "text": "unrelated story"}]
        r, _ = self._draft("USED: 2\nNarrative.", live=live)
        self.assertEqual(r.source_ids, ["live-2"])

    def test_TC315_none_used_means_no_counter_narrative(self):
        r, _ = self._draft("USED: none\n")
        self.assertEqual(r.status, "no_evidence")
        self.assertEqual(r.sources, [])
        self.assertEqual(r.source_ids, [])

    def test_TC316_an_answer_without_the_used_line_counts_every_item_as_used(self):
        r, _ = self._draft("Just a plain narrative.")
        self.assertEqual(r.status, "drafted")
        self.assertEqual(r.source_ids, ["live-1"])

    def test_TC317_out_of_range_numbers_are_ignored(self):
        self.assertEqual(narrative_drafter._parse_used("USED: 7, 1\ntext", 2), ([0], "text"))
        self.assertEqual(narrative_drafter._parse_used("used: 9\ntext", 2), ([0, 1], "text"))
        self.assertEqual(narrative_drafter._parse_used("USED: none", 2), ([], ""))

    def test_TC318_an_item_found_both_live_and_in_the_store_is_listed_once(self):
        vector = {"documents": [["same doc", "stored doc"]], "ids": [["live-1", "doc-9"]]}
        _, llm = self._draft("USED: 1\nx", vector=vector)
        prompt = llm.call_args[0][0]
        self.assertEqual(prompt.count("[1]"), 1)
        self.assertIn("[2] stored doc", prompt)
        self.assertNotIn("[3]", prompt)

    def test_TC319_no_live_evidence_and_nothing_in_the_store_never_calls_the_model(self):
        with mock.patch.object(narrative_drafter, "search_documents", return_value=NO_VECTOR), \
             mock.patch.object(narrative_drafter, "complete", side_effect=AssertionError("no LLM")) as llm:
            r = narrative_drafter.draft_narrative("claim", [])
        self.assertEqual(r.status, "no_evidence")
        llm.assert_not_called()


class TestEvidenceNode(unittest.TestCase):
    STATE = {"claim": "Rahul Gandhi AI video", "text": HI_CLAIM, "language": "hi",
             "category": "elections_civic", "url": "https://origin.test/p"}

    def test_TC320_the_node_looks_up_evidence_for_this_claim_and_audits_it(self):
        found = ef.LiveEvidence(docs=LIVE, counts={"rss": 1}, elapsed_s=1.5)
        with mock.patch.object(wf, "gather_live_evidence", return_value=found) as gather, \
             mock.patch.object(wf, "create_audit_event") as audit:
            out = wf.evidence_node(self.STATE)
        args, kwargs = gather.call_args
        self.assertEqual(args, ("Rahul Gandhi AI video", HI_CLAIM, "hi"))
        self.assertEqual(kwargs["exclude_urls"], {"https://origin.test/p"})
        self.assertEqual(out["live_evidence"], LIVE)
        self.assertEqual(audit.call_args.args[1], "evidence_fetched")
        self.assertIn("1 from rss", audit.call_args.args[2])

    def test_TC321_finding_nothing_writes_no_audit_event(self):
        with mock.patch.object(wf, "gather_live_evidence", return_value=ef.LiveEvidence()), \
             mock.patch.object(wf, "create_audit_event") as audit:
            out = wf.evidence_node(self.STATE)
        self.assertEqual(out["live_evidence"], [])
        audit.assert_not_called()

    def test_TC322_a_crash_in_the_lookup_never_stops_the_pipeline(self):
        with mock.patch.object(wf, "gather_live_evidence", side_effect=RuntimeError("boom")):
            self.assertEqual(wf.evidence_node(self.STATE), {"live_evidence": []})

    def _narrative(self, result, live=LIVE):
        upsert = mock.Mock()
        with mock.patch.object(wf, "draft_narrative", return_value=result) as draft, \
             mock.patch.object(wf, "upsert_claim", upsert), mock.patch.object(wf, "create_audit_event"), \
             mock.patch.object(wf, "store_live_evidence", return_value=[]) as store:
            wf.narrative_node({"claim": "c", "category": "elections_civic", "live_evidence": live})
        return draft, upsert, store

    def test_TC323_the_narrative_receives_the_evidence_and_the_claim_stores_the_source_details(self):
        result = SimpleNamespace(narrative="n", confidence=0.8, status="drafted", sources=["t"],
                                 source_ids=["live-1"], source_meta=[{"id": "live-1", "url": "https://v.test/1"}])
        draft, upsert, _ = self._narrative(result)
        self.assertEqual(draft.call_args.args, ("c", LIVE))
        fields = upsert.call_args.args[1]
        self.assertIn("https://v.test/1", fields["rag_source_meta"])
        self.assertEqual(fields["evidence_live_count"], 1)

    def test_TC339_only_the_live_evidence_the_narrative_relied_on_is_stored(self):
        live = LIVE + [{**LIVE[0], "id": "live-2", "text": "rejected as another claim"}]
        result = SimpleNamespace(narrative="n", confidence=0.8, status="drafted", sources=["t"],
                                 source_ids=["live-2"], source_meta=[])
        _, upsert, store = self._narrative(result, live=live)
        stored = store.call_args.args[0]
        self.assertEqual([d["id"] for d in stored], ["live-2"])
        self.assertEqual(store.call_args.kwargs["domain"], "elections_civic")
        self.assertEqual(upsert.call_args.args[1]["evidence_live_count"], 1)

    def test_TC340_when_the_narrative_rejects_all_live_evidence_nothing_is_stored(self):
        result = SimpleNamespace(narrative="No supporting information found.", confidence=0.0,
                                 status="no_evidence", sources=[], source_ids=[], source_meta=[])
        _, upsert, store = self._narrative(result)
        self.assertEqual(store.call_args.args[0], [])
        self.assertEqual(upsert.call_args.args[1]["evidence_live_count"], 0)

    def test_TC341_a_storage_failure_does_not_stop_the_narrative(self):
        result = SimpleNamespace(narrative="n", confidence=0.8, status="drafted", sources=["t"],
                                 source_ids=["live-1"], source_meta=[])
        upsert = mock.Mock()
        with mock.patch.object(wf, "draft_narrative", return_value=result), \
             mock.patch.object(wf, "upsert_claim", upsert), mock.patch.object(wf, "create_audit_event"), \
             mock.patch.object(wf, "store_live_evidence", return_value=["store live-1: chroma down"]):
            out = wf.narrative_node({"claim": "c", "live_evidence": LIVE})
        self.assertEqual(out["narrative_status"], "drafted")
        upsert.assert_called_once()

    def test_TC324_the_evidence_step_sits_between_spread_and_narrative(self):
        edges = {(a, b) for a, b in wf.workflow.edges}
        self.assertIn(("spread", "evidence"), edges)
        self.assertIn(("evidence", "narrative"), edges)
        self.assertNotIn(("spread", "narrative"), edges)


class TestEvidenceApi(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        cls.main = main

    @staticmethod
    def _req_resp(path: str = "/api/evidence", method: str = "POST"):
        from starlette.requests import Request
        from starlette.responses import Response
        return Request({"type": "http", "method": method, "path": path, "headers": [], "client": ("127.0.0.1", 0)}), Response()

    def test_TC325_an_injected_snippet_is_marked_as_added_by_the_user_with_its_link(self):
        m = self.main
        req, resp = self._req_resp("/api/evidence", "POST")
        with mock.patch.object(m, "add_document") as add, mock.patch.object(m, "count_documents", return_value=5):
            out = m.add_evidence(req, resp, "WHO says the vaccine is safe", url="https://who.int/x", domain="public_health")
        kw = add.call_args.kwargs
        self.assertTrue(out["ok"])
        self.assertEqual(kw["source_type"], "user")
        self.assertEqual(kw["url"], "https://who.int/x")
        self.assertEqual(kw["domain"], "public_health")
        self.assertEqual(kw["publisher"], "Added by you")
        self.assertEqual(kw["language"], "en")

    def test_TC326_injecting_telugu_text_records_telugu(self):
        m = self.main
        req, resp = self._req_resp("/api/evidence", "POST")
        with mock.patch.object(m, "add_document") as add, mock.patch.object(m, "count_documents", return_value=1):
            m.add_evidence(req, resp, "తెలంగాణలో నిపా వైరస్ అలర్ట్ కొనసాగుతోంది")
        self.assertEqual(add.call_args.kwargs["language"], "te")

    def test_TC327_blank_text_is_refused(self):
        req, resp = self._req_resp("/api/evidence", "POST")
        self.assertFalse(self.main.add_evidence(req, resp, "   ")["ok"])

    def test_TC328_listing_reports_counts_by_source_type_and_the_available_sources(self):
        m = self.main
        req, resp = self._req_resp("/api/evidence", "GET")
        docs = [{"id": "a", "source_type": "live"}, {"id": "b", "source_type": "live"}, {"id": "c", "source_type": "user"}]
        with mock.patch.object(m, "list_documents", return_value=docs), \
             mock.patch.object(m, "claim_usage_by_evidence", return_value={"a": [{"id": "clm-1"}]}), \
             mock.patch.object(m, "count_documents", return_value=3):
            out = m.get_evidence(req, resp)
        self.assertEqual(out["by_source_type"], {"live": 2, "user": 1})
        self.assertEqual(out["documents"][0]["used_by"], [{"id": "clm-1"}])
        self.assertEqual(out["documents"][2]["used_by"], [])
        self.assertIn("factcheck_api", out["sources"])

    CLAIM = {"id": "clm-1", "claim": "Rahul Gandhi AI video", "original_text": HI_CLAIM, "language": "hi",
             "category": "elections_civic", "url": "https://origin.test/p", "narrative_status": "no_evidence"}

    def _refresh(self, draft, claims=None):
        m = self.main
        req, resp = self._req_resp("/api/claims/clm-1/evidence/refresh", "POST")
        found = ef.LiveEvidence(docs=LIVE, counts={"rss": 1})
        with mock.patch.object(m, "list_claims", return_value=claims if claims is not None else [self.CLAIM]), \
             mock.patch.object(m.evidence_fetcher, "gather_live_evidence", return_value=found) as gather, \
             mock.patch.object(m.evidence_fetcher, "store_live_evidence", return_value=[]) as store, \
             mock.patch.object(m, "draft_narrative", **draft), \
             mock.patch.object(m, "upsert_claim") as upsert, \
             mock.patch.object(m, "create_audit_event") as audit:
            out = m.refresh_claim_evidence("clm-1", req, resp)
        self.stored = store.call_args.args[0] if store.called else None
        return out, gather, upsert, audit

    def test_TC329_refreshing_a_claim_fetches_evidence_and_redrafts_the_narrative(self):
        result = SimpleNamespace(narrative="Fixed.", confidence=0.8, status="drafted", sources=["t"],
                                 source_ids=["live-1"], source_meta=[{"id": "live-1"}])
        out, gather, upsert, audit = self._refresh(dict(return_value=result))
        self.assertTrue(out["drafted"])
        self.assertEqual(out["live_found"], 1)
        self.assertEqual(gather.call_args.args, ("Rahul Gandhi AI video", HI_CLAIM, "hi"))
        fields = upsert.call_args.args[1]
        self.assertEqual(fields["narrative_status"], "drafted")
        self.assertEqual(fields["rag_source_ids"], '["live-1"]')
        self.assertEqual(audit.call_args.args[1], "evidence_refreshed")
        self.assertEqual([d["id"] for d in self.stored], ["live-1"])

    def test_TC330_a_model_failure_is_reported_but_the_evidence_is_kept(self):
        out, _, upsert, _ = self._refresh(dict(side_effect=RuntimeError("quota")))
        self.assertFalse(out["drafted"])
        self.assertEqual(out["live_found"], 1)
        self.assertIn("quota", out["narrative_error"])
        upsert.assert_not_called()
        self.assertIsNone(self.stored)       # nothing was relied on, so nothing is stored

    def test_TC331_an_unknown_claim_is_a_404(self):
        from fastapi import HTTPException
        m = self.main
        req, resp = self._req_resp("/api/claims/clm-none/evidence/refresh", "POST")
        with mock.patch.object(m, "list_claims", return_value=[]):
            with self.assertRaises(HTTPException) as ctx:
                m.refresh_claim_evidence("clm-none", req, resp)
        self.assertEqual(ctx.exception.status_code, 404)

    def test_TC332_bulk_refresh_targets_only_claims_without_a_drafted_narrative(self):
        m = self.main
        req, resp = self._req_resp("/api/evidence/refresh", "POST")
        claims = [{**self.CLAIM, "id": "a", "narrative_status": "drafted"},
                  {**self.CLAIM, "id": "b", "narrative_status": "no_evidence"},
                  {**self.CLAIM, "id": "c"}]
        m._evidence_run.update(state="idle")
        with mock.patch.object(m, "list_claims", return_value=claims), \
             mock.patch.object(m.threading, "Thread") as thread:
            out = m.refresh_all_evidence(req, resp)
        self.assertEqual(out["total"], 2)
        self.assertEqual([c["id"] for c in thread.call_args.kwargs["args"][0]], ["b", "c"])
        m._evidence_run.update(state="idle")
        with mock.patch.object(m, "list_claims", return_value=claims), mock.patch.object(m.threading, "Thread") as t2:
            self.assertEqual(m.refresh_all_evidence(req, resp, all_claims=True)["total"], 3)
        m._evidence_run.update(state="idle")

    def test_TC333_a_bulk_refresh_already_running_is_not_started_twice(self):
        m = self.main
        req, resp = self._req_resp("/api/evidence/refresh", "POST")
        m._evidence_run.update(state="running", total=4, done=1)
        with mock.patch.object(m.threading, "Thread") as thread, mock.patch.object(m, "list_claims") as lc:
            out = m.refresh_all_evidence(req, resp)
        self.assertFalse(out["started"])
        thread.assert_not_called()
        lc.assert_not_called()
        m._evidence_run.update(state="idle")

    def test_TC334_the_bulk_worker_stops_after_three_failures_in_a_row(self):
        m = self.main
        m._evidence_run.update(state="running", total=6, done=0, found=0, drafted=0, failed=0, error="")
        with mock.patch.object(m, "_redraft_with_live_evidence", side_effect=RuntimeError("quota")) as one:
            m._bulk_refresh_worker([self.CLAIM] * 6)
        self.assertEqual(one.call_count, 3)
        self.assertEqual(m._evidence_run["failed"], 3)
        self.assertEqual(m._evidence_run["state"], "done")
        m._evidence_run.update(state="idle")

    def test_TC335_the_bulk_worker_counts_what_it_found_and_drafted(self):
        m = self.main
        m._evidence_run.update(state="running", total=2, done=0, found=0, drafted=0, failed=0, error="")
        outs = [{"live_found": 2, "drafted": True}, {"live_found": 1, "drafted": False}]
        with mock.patch.object(m, "_redraft_with_live_evidence", side_effect=outs):
            m._bulk_refresh_worker([self.CLAIM, self.CLAIM])
        self.assertEqual((m._evidence_run["found"], m._evidence_run["drafted"], m._evidence_run["done"]), (3, 1, 2))
        m._evidence_run.update(state="idle")


if __name__ == "__main__":
    unittest.main()
