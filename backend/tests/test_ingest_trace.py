"""
Tests for injecting a claim with a link: reading the link safely, searching for
other places that carried the claim, and tracing the earliest sighting.

Offline: no network and no Neo4j. Run from backend/:

    python -m unittest tests.test_ingest_trace -v
"""

import os
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.setdefault("CHROMA_PATH", os.path.join(BACKEND, "chroma_db"))

from agents import origin_tracer                          # noqa: E402
from ingestion import link_probe as lp                    # noqa: E402
from ingestion import sightings as sg                     # noqa: E402
from workflow import graph as wf                          # noqa: E402

CLAIM = "A video shows Rahul Gandhi challenging PM Modi to recite the two times table"
ORIGINAL = "मोदी जी को दो का पहाड़ा भी नहीं आता राहुल गांधी वीडियो"


def cand(title, publisher="Kumar News India", url="https://example.com/a", published="2026-12-08T08:44:58Z",
         via="youtube", platform="youtube", language="en"):
    return {"text": title, "title": title, "publisher": publisher, "url": url, "published": published,
            "language": language, "platform": platform, "via": via}


class TestReadingALink(unittest.TestCase):
    def test_TC342_platforms_are_recognised_and_lookalike_hosts_are_not(self):
        self.assertEqual(lp.detect_platform("https://www.youtube.com/watch?v=x"), "youtube")
        self.assertEqual(lp.detect_platform("https://youtu.be/x"), "youtube")
        self.assertEqual(lp.detect_platform("https://mobile.twitter.com/u/status/1"), "x")
        self.assertEqual(lp.detect_platform("https://t.me/chan/4"), "telegram")
        self.assertEqual(lp.detect_platform("https://factly.in/x"), "news")
        self.assertEqual(lp.detect_platform("https://notyoutube.com/x"), "news")
        self.assertEqual(lp.detect_platform("https://youtube.com.evil.example/x"), "news")

    def test_TC343_a_link_is_cleaned_and_things_that_are_not_links_are_rejected(self):
        self.assertEqual(lp.clean_url("  factly.in/a "), "https://factly.in/a")
        self.assertEqual(lp.clean_url('"https://x.com/u/status/1"'), "https://x.com/u/status/1")
        for bad in ("", "   ", "not a url at all", "example", "ftp://example.com/x", "javascript:alert(1)",
                    "file:///etc/passwd", "http://"):
            self.assertEqual(lp.clean_url(bad), "", bad)

    def test_TC344_times_in_every_common_format_become_one_sortable_utc_form(self):
        want = "2026-12-08T14:30:00Z"
        for raw in ("2026-12-08T14:30:00Z", "2026-12-08T14:30:00+00:00", "2026-12-08 14:30:00",
                    "Tue, 08 Dec 2026 14:30:00 GMT", "20261208T143000Z", "2026-12-08T20:00:00+0530"):
            self.assertEqual(lp.to_iso(raw), want, raw)
        for raw in ("", None, "garbage", "yesterday"):
            self.assertEqual(lp.to_iso(raw), "", raw)

    def test_TC345_an_x_post_id_gives_the_exact_time_it_was_posted(self):
        self.assertEqual(lp.snowflake_time("1858520070546309423"), "2024-11-18T14:38:09Z")
        self.assertEqual(lp.snowflake_time("123"), "")
        self.assertEqual(lp.snowflake_time("abc"), "")

    def test_TC346_page_metadata_is_read_from_open_graph_json_ld_and_time_tags(self):
        page = """<html><head><title>Fallback title</title>
          <meta property="og:title" content="Fact Check: video is AI-made">
          <meta property="og:description" content="The clip was edited.">
          <meta property="og:site_name" content="Factly">
          <meta name="author" content="Nitish Dhonge">
          <meta property="article:published_time" content="2026-12-07T09:34:30+00:00"></head></html>"""
        got = lp.parse_page(page)
        self.assertEqual(got["title"], "Fact Check: video is AI-made")
        self.assertEqual(got["description"], "The clip was edited.")
        self.assertEqual(got["site_name"], "Factly")
        self.assertEqual(got["author"], "Nitish Dhonge")
        self.assertEqual(got["published_at"], "2026-12-07T09:34:30Z")
        ld = ('<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","datePublished":'
              '"2026-12-06T01:00:00Z","author":[{"name":"A B"}]}]}</script><time datetime="2020-01-01">x</time>')
        got = lp.parse_page("<title>T</title>" + ld)
        self.assertEqual(got["published_at"], "2026-12-06T01:00:00Z")
        self.assertEqual(got["author"], "A B")
        self.assertEqual(lp.parse_page("<title>T</title><time datetime='2026-05-05T10:00:00Z'>")["published_at"],
                         "2026-05-05T10:00:00Z")
        self.assertEqual(lp.parse_page("not html at all")["published_at"], "")

    def test_TC347_private_loopback_and_metadata_addresses_are_refused_before_any_connection(self):
        with mock.patch("socket.create_connection") as conn:
            for url in ("http://10.0.0.5/", "http://127.0.0.1:8000/api/claims", "http://[::1]/",
                        "http://169.254.169.254/latest/meta-data/", "http://192.168.1.1/", "http://0.0.0.0/",
                        "http://localhost/", "http://service.internal/"):
                info = lp.probe_link(url)
                self.assertFalse(info.ok, url)
                self.assertTrue(info.error, url)
            conn.assert_not_called()

    def test_TC348_a_name_that_resolves_to_a_private_address_is_refused_too(self):
        fake = [(2, 1, 6, "", ("10.1.2.3", 443))]
        with mock.patch("socket.getaddrinfo", return_value=fake), mock.patch("socket.create_connection") as conn:
            info = lp.probe_link("https://innocent-looking.example.com/page")
        self.assertIn("private or internal", info.error)
        conn.assert_not_called()

    def test_TC349_a_connection_that_lands_on_a_private_address_is_closed_before_use(self):
        sock = mock.Mock()
        sock.getpeername.return_value = ("127.0.0.1", 80)
        with mock.patch("socket.create_connection", return_value=sock):
            with self.assertRaises(lp.UnsafeAddress):
                lp._safe_create_connection(("example.com", 80), 5)
        sock.close.assert_called_once()
        sock.getpeername.return_value = ("93.184.216.34", 80)
        with mock.patch("socket.create_connection", return_value=sock):
            self.assertIs(lp._safe_create_connection(("example.com", 80), 5), sock)

    def test_TC350_a_readable_page_gives_platform_outlet_author_time_and_text(self):
        page = ('<meta property="og:title" content="Fake video of Rahul Gandhi">'
                '<meta property="og:description" content="Edited clip circulating">'
                '<meta property="og:site_name" content="Factly">'
                '<meta property="article:published_time" content="2026-12-07T09:34:30Z">')
        with mock.patch.object(lp, "fetch", return_value=("https://factly.in/a", "text/html", page)):
            info = lp.probe_link("factly.in/a")
        self.assertTrue(info.ok)
        self.assertEqual((info.platform, info.site_name, info.published_at),
                         ("news", "Factly", "2026-12-07T09:34:30Z"))
        self.assertEqual(info.text, "Fake video of Rahul Gandhi. Edited clip circulating")

    def test_TC351_an_unreadable_page_still_reports_the_platform_and_host(self):
        with mock.patch.object(lp, "fetch", side_effect=OSError("boom")):
            info = lp.probe_link("https://www.example.org/post/1")
        self.assertFalse(info.ok)
        self.assertEqual(info.platform, "news")
        self.assertEqual(info.site_name, "example.org")
        self.assertIn("could not be opened", info.error)

    def test_TC352_an_x_link_gets_its_time_from_the_id_and_its_text_from_oembed(self):
        oembed = '{"author_name":"Narendra Modi","author_url":"https://twitter.com/narendramodi",' \
                 '"html":"<blockquote><p lang=\\"en\\">Hello &amp; welcome</p>&mdash; Narendra Modi</blockquote>"}'
        with mock.patch.object(lp, "fetch", return_value=("u", "application/json", oembed)):
            info = lp.probe_link("https://x.com/narendramodi/status/1858520070546309423")
        self.assertEqual(info.platform, "x")
        self.assertEqual(info.published_at, "2024-11-18T14:38:09Z")
        self.assertEqual(info.site_name, "@narendramodi")
        self.assertEqual(info.text, "Hello & welcome")

    def test_TC353_a_youtube_link_uses_the_data_api_for_title_channel_and_upload_time(self):
        api = '{"items":[{"snippet":{"title":"Modi ji ko pahada","description":"clip","channelTitle":' \
              '"Kumar News India","publishedAt":"2026-12-08T08:44:58Z"}}]}'
        with mock.patch.dict(os.environ, {"YOUTUBE_API_KEY": "k"}), \
             mock.patch.object(lp, "fetch", return_value=("u", "application/json", api)) as f:
            info = lp.probe_link("https://youtu.be/dQw4w9WgXcQ?si=abc")
        self.assertIn("id=dQw4w9WgXcQ", f.call_args.args[0])
        self.assertEqual((info.site_name, info.published_at), ("Kumar News India", "2026-12-08T08:44:58Z"))
        self.assertEqual(info.author, "Kumar News India")


class TestSightings(unittest.TestCase):
    def test_TC354_posts_carrying_the_claim_are_kept_and_unrelated_ones_are_not(self):
        got = sg.choose(CLAIM, "", [
            cand("Rahul Gandhi challenges PM Modi to recite two times table video", url="https://a.test/1"),
            cand("Virat Kohli scores a century against Australia in Perth", url="https://a.test/2"),
        ])
        self.assertEqual([g["url"] for g in got], ["https://a.test/1"])
        self.assertEqual(got[0]["outlet"], "Kumar News India")
        self.assertEqual(got[0]["platform"], "youtube")

    def test_TC355_fact_checks_are_never_counted_as_places_the_claim_came_from(self):
        same = "Rahul Gandhi challenges PM Modi to recite two times table video"
        got = sg.choose(CLAIM, "", [
            cand(same, publisher="FACTLY", url="https://a.test/1"),
            cand(same, publisher="Boom Live", url="https://a.test/2"),
            cand("Fact Check: " + same, publisher="Some Channel", url="https://a.test/3"),
            cand("फैक्ट चेक: " + same, publisher="Some Channel", url="https://a.test/4"),
            cand(same, publisher="WHO", url="https://a.test/5"),
            cand(same, publisher="Whole Foods Daily", url="https://a.test/6"),
        ])
        self.assertEqual([g["url"] for g in got], ["https://a.test/6"])

    def test_TC356_the_post_the_person_pasted_and_duplicates_are_not_listed_again(self):
        same = "Rahul Gandhi challenges PM Modi to recite two times table video"
        got = sg.choose(CLAIM, "", [cand(same, url="https://a.test/own/"), cand(same, url="https://a.test/x"),
                                    cand(same, url="https://a.test/x/")],
                        exclude_urls={"https://a.test/own"})
        self.assertEqual([g["url"] for g in got], ["https://a.test/x"])

    def test_TC357_a_hindi_claim_matches_hindi_posts_on_its_own_wording(self):
        got = sg.choose(CLAIM, ORIGINAL, [
            cand("मोदी जी को दो का पहाड़ा भी नहीं आता राहुल गांधी", url="https://a.test/hi", language="hi"),
            cand("आज का राशिफल सभी राशियों के लिए", url="https://a.test/other", language="hi"),
        ])
        self.assertEqual([g["url"] for g in got], ["https://a.test/hi"])

    def test_TC358_no_more_than_the_limit_are_kept(self):
        many = [cand("Rahul Gandhi challenges PM Modi to recite two times table video", url=f"https://a.test/{i}")
                for i in range(sg.MAX_SIGHTINGS + 5)]
        self.assertEqual(len(sg.choose(CLAIM, "", many)), sg.MAX_SIGHTINGS)

    def _sources(self, **over):
        base = dict(rss_sightings=mock.Mock(return_value=[]), youtube_sightings=mock.Mock(return_value=[]),
                    gdelt_sightings=mock.Mock(return_value=[]), newsapi_sightings=mock.Mock(return_value=[]))
        base.update(over)
        return mock.patch.multiple(sg, **base)

    def test_TC359_sources_are_combined_and_one_failing_does_not_stop_the_rest(self):
        good = cand("Rahul Gandhi challenges PM Modi to recite two times table video", url="https://a.test/1")
        with self._sources(youtube_sightings=mock.Mock(return_value=[good]),
                           gdelt_sightings=mock.Mock(side_effect=RuntimeError("GDELT is busy right now")),
                           newsapi_sightings=mock.Mock(side_effect=RuntimeError("NewsAPI limit reached for now"))):
            r = sg.find_sightings(CLAIM, "", "en")
        self.assertEqual([i["url"] for i in r.items], ["https://a.test/1"])
        self.assertEqual(r.counts, {"youtube": 1})
        self.assertIn("youtube", r.searched)
        self.assertEqual(len(r.errors), 2)

    def test_TC360_the_search_can_be_switched_off(self):
        with mock.patch.dict(os.environ, {"SIGHTING_SEARCH": "0"}), self._sources() as _:
            r = sg.find_sightings(CLAIM, "", "en")
            self.assertEqual((r.items, r.searched), ([], []))
            sg.youtube_sightings.assert_not_called()

    def test_TC361_newsapi_backs_off_for_an_hour_after_it_says_it_is_rate_limited(self):
        sg._newsapi_blocked_until = 0.0
        body = '{"status":"error","code":"rateLimited","message":"too many requests"}'
        with mock.patch.dict(os.environ, {"NEWS_API_KEY": "k"}), \
             mock.patch.object(sg, "fetch", return_value=("u", "application/json", body)) as f:
            with self.assertRaises(RuntimeError):
                sg.newsapi_sightings({"rahul", "gandhi", "modi", "table"})
            self.assertEqual(sg.newsapi_sightings({"rahul", "gandhi", "modi", "table"}), [])
            self.assertEqual(f.call_count, 1)
        sg._newsapi_blocked_until = 0.0

    def test_TC362_gdelt_dates_are_converted_and_a_busy_answer_is_reported(self):
        body = '{"articles":[{"title":"T","domain":"d.com","url":"https://d.com/1","seendate":"20261208T143000Z"}]}'
        with mock.patch.object(sg, "fetch", return_value=("u", "application/json", body)):
            out = sg.gdelt_sightings({"rahul", "gandhi", "modi", "table"})
        self.assertEqual(out[0]["published"], "2026-12-08T14:30:00Z")
        with mock.patch.object(sg, "fetch", return_value=("u", "text/html", "Please limit requests")):
            with self.assertRaises(RuntimeError):
                sg.gdelt_sightings({"rahul", "gandhi", "modi", "table"})


class TestTracingEarliest(unittest.TestCase):
    def test_TC363_the_earliest_is_chosen_by_real_time_across_different_date_formats(self):
        rows = [
            {"outlet": "B", "platform": "rss", "url": "u2", "timestamp": "Tue, 09 Dec 2026 10:00:00 GMT"},
            {"outlet": "A", "platform": "youtube", "url": "u1", "timestamp": "2026-12-08T08:44:58Z"},
            {"outlet": "C", "platform": "news", "url": "u3", "timestamp": ""},
            {"outlet": "D", "platform": "x", "url": "u4", "timestamp": "2026-12-08T20:00:00+0530"},
        ]
        driver = mock.MagicMock()
        driver.session.return_value.__enter__.return_value.run.return_value = [dict(r) for r in rows]
        with mock.patch.object(origin_tracer, "driver", driver):
            out = origin_tracer._load_outlets("claim")
        # A 08:44Z, D 14:30Z (20:00 at +05:30), B next day, C has no time and goes last.
        self.assertEqual([o["outlet"] for o in out], ["A", "D", "B", "C"])
        self.assertEqual(out[1]["timestamp"], "2026-12-08T14:30:00Z")      # normalised for display
        self.assertEqual(out[3]["timestamp"], "")

    def test_TC364_sightings_are_recorded_against_the_claim_and_the_earliest_wins(self):
        timeline = [{"outlet": "Kumar News", "platform": "youtube", "url": "https://y/1",
                     "timestamp": "2026-12-08T08:44:58Z"},
                    {"outlet": "Own post", "platform": "news", "url": "https://p", "timestamp": "2026-12-09T01:00:00Z"}]
        sights = [{"outlet": "Kumar News", "platform": "youtube", "url": "https://y/1",
                   "published_at": "Tue, 08 Dec 2026 08:44:58 GMT"}]
        with mock.patch.object(origin_tracer, "_record_sighting") as rec, \
             mock.patch.object(origin_tracer, "_load_outlets", return_value=timeline), \
             mock.patch.object(origin_tracer, "_summarize", return_value="s"):
            r = origin_tracer.trace_origin("claim", platform="news", url="https://p", source_name="Own post",
                                           published_at="2026-12-09T01:00:00Z", sightings=sights)
        calls = [c.args for c in rec.call_args_list]
        self.assertEqual(len(calls), 2)                                  # the post itself + the sighting
        self.assertEqual(calls[1][1:], ("https://y/1", "Kumar News", "youtube", "https://y/1",
                                        "2026-12-08T08:44:58Z"))         # time normalised on the way in
        self.assertEqual((r.source, r.status, r.outlet_count), ("Kumar News", "traced", 2))

    def test_TC380_a_searched_claim_with_no_sighting_says_so_instead_of_claiming_it_was_seen_before(self):
        with mock.patch.object(origin_tracer, "_load_outlets", return_value=[]),              mock.patch.object(origin_tracer, "_claim_exists", return_value=True):
            searched = origin_tracer.trace_origin("claim", sightings=[])
            not_searched = origin_tracer.trace_origin("claim")
        self.assertEqual(searched.status, "not_found")
        self.assertIn("No post carrying this claim was found", searched.summary)
        self.assertEqual(not_searched.status, "seen_before")                   # old behaviour for pulled posts

    def test_TC381_only_a_searched_claim_says_nothing_else_was_found(self):
        one = [{"outlet": "PolitiFact", "platform": "rss", "url": "u", "timestamp": "2026-12-03T19:29:13Z"}]
        searched = origin_tracer._summarize("c", "PolitiFact", "2026-12-03T19:29:13Z", one, searched=True)
        pulled = origin_tracer._summarize("c", "PolitiFact", "2026-12-03T19:29:13Z", one)
        self.assertIn("No other sighting of this claim was found in the sources searched", searched)
        self.assertNotIn("sources searched", pulled)
        self.assertIn("re-run ingestion", pulled)

    def test_TC365_a_failing_write_for_one_sighting_does_not_stop_the_trace(self):
        with mock.patch.object(origin_tracer, "_record_sighting", side_effect=RuntimeError("neo4j down")), \
             mock.patch.object(origin_tracer, "_load_outlets", return_value=[]), \
             mock.patch.object(origin_tracer, "_claim_exists", return_value=False):
            r = origin_tracer.trace_origin("claim", sightings=[{"outlet": "x", "url": "https://x"}])
        self.assertEqual(r.status, "not_found")


class TestGraphUsesSightings(unittest.TestCase):
    STATE = {"claim": "c", "text": ORIGINAL, "language": "hi", "url": "https://own.test/p", "platform": "news"}
    ORIGIN = SimpleNamespace(source="s", confidence=0.5, status="traced", first_seen="t", outlet_count=1,
                             summary="", timeline=[])

    def _run(self, state, **over):
        actions = []
        patches = dict(
            find_sightings=mock.Mock(return_value=sg.Sightings(items=[{"outlet": "o", "url": "u"}],
                                                               counts={"youtube": 1}, searched=["rss", "youtube"])),
            trace_origin=mock.Mock(return_value=self.ORIGIN), upsert_claim=mock.Mock(),
            create_audit_event=mock.Mock(side_effect=lambda cid, a, d: actions.append(a)))
        patches.update(over)
        with mock.patch.multiple(wf, **patches):
            wf.trace_node(state)
        return patches, actions

    def test_TC366_a_typed_in_claim_triggers_the_search_and_passes_what_it_found_to_the_tracer(self):
        p, actions = self._run({**self.STATE, "find_sightings": True})
        self.assertEqual(p["find_sightings"].call_args.args, ("c", ORIGINAL, "hi"))
        self.assertEqual(p["find_sightings"].call_args.kwargs["exclude_urls"], {"https://own.test/p"})
        self.assertEqual(p["trace_origin"].call_args.kwargs["sightings"], [{"outlet": "o", "url": "u"}])
        self.assertEqual(actions, ["sightings_searched", "origin_traced"])

    def test_TC367_pulled_posts_do_not_search_again(self):
        p, actions = self._run(dict(self.STATE))
        p["find_sightings"].assert_not_called()
        self.assertIsNone(p["trace_origin"].call_args.kwargs["sightings"])      # "not searched"
        self.assertEqual(actions, ["origin_traced"])

    def test_TC368_a_search_that_crashes_leaves_the_origin_built_from_the_link_alone(self):
        p, actions = self._run({**self.STATE, "find_sightings": True},
                               find_sightings=mock.Mock(side_effect=RuntimeError("boom")))
        self.assertIsNone(p["trace_origin"].call_args.kwargs["sightings"])
        self.assertEqual(actions, ["origin_traced"])


class TestIngestEndpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main
        cls.main = main

    def _post(self, **kw):
        m = self.main
        graph = mock.Mock()
        graph.invoke.return_value = {"claim": "c"}
        with mock.patch.object(m, "misinformation_graph", graph):
            out = m.ingest_single_post(**kw)
        return out, graph.invoke.call_args.args[0] if graph.invoke.called else None

    def _expect_422(self, **kw):
        from fastapi import HTTPException
        with self.assertRaises(HTTPException) as cm:
            self._post(**kw)
        self.assertEqual(cm.exception.status_code, 422)
        return cm.exception.detail

    def test_TC369_text_with_no_link_still_runs_and_still_searches_for_sightings(self):
        out, state = self._post(text="Hot lemon water cures cancer")
        self.assertIsNone(out["link"])
        self.assertTrue(state["find_sightings"])
        self.assertEqual(state["platform"], "manual")

    def test_TC370_a_link_sets_platform_account_time_and_url_and_a_link_alone_is_enough(self):
        info = lp.LinkInfo(ok=True, requested_url="https://youtu.be/x", url="https://www.youtube.com/watch?v=x",
                           platform="youtube", site_name="Kumar News India", title="Modi ji ko pahada",
                           author="Kumar News India", published_at="2026-12-08T08:44:58Z",
                           text="Modi ji ko pahada. clip")
        with mock.patch.object(self.main, "probe_link", return_value=info):
            out, state = self._post(url="https://youtu.be/x")
        self.assertEqual(state["text"], "Modi ji ko pahada. clip")
        self.assertEqual(state["platform"], "youtube")
        self.assertEqual(state["url"], "https://www.youtube.com/watch?v=x")
        self.assertEqual(state["author"], "Kumar News India")
        self.assertEqual(state["published_at"], "2026-12-08T08:44:58Z")
        self.assertEqual(state["post_source"], "Kumar News India")
        self.assertEqual(out["link"]["platform_label"], "YouTube")

    def test_TC371_what_the_person_typed_beats_what_the_page_says(self):
        info = lp.LinkInfo(ok=True, url="https://f.in/a", platform="news", site_name="Factly", author="Page Author",
                           published_at="2026-12-07T09:34:30Z", text="page text")
        with mock.patch.object(self.main, "probe_link", return_value=info):
            _, state = self._post(text="my own wording", url="https://f.in/a", author="  Me ",
                                  published_at="2026-12-01 10:00")
        self.assertEqual((state["text"], state["author"], state["published_at"]),
                         ("my own wording", "Me", "2026-12-01T10:00:00Z"))

    def test_TC372_nothing_to_analyse_is_refused_with_a_clear_sentence(self):
        self.assertIn("claim text", self._expect_422())
        bad = lp.LinkInfo(requested_url="https://x.test", url="https://x.test", platform="news",
                          error="The page could not be opened (HTTP 404)")
        with mock.patch.object(self.main, "probe_link", return_value=bad):
            detail = self._expect_422(url="https://x.test")
        self.assertIn("HTTP 404", detail)
        self.assertIn("Paste the post's text", detail)

    def test_TC373_an_unreadable_page_is_fine_when_the_person_typed_the_text(self):
        bad = lp.LinkInfo(requested_url="https://x.test/p", url="https://x.test/p", platform="news",
                          site_name="x.test", error="The page could not be opened (HTTP 404)")
        with mock.patch.object(self.main, "probe_link", return_value=bad):
            out, state = self._post(text="Some claim", url="https://x.test/p")
        self.assertEqual((state["platform"], state["url"], state["post_source"]), ("news", "https://x.test/p", "x.test"))
        self.assertFalse(out["link"]["ok"])

    def test_TC374_a_private_link_is_refused_and_never_reaches_the_pipeline(self):
        m = self.main
        graph = mock.Mock()
        with mock.patch.object(m, "misinformation_graph", graph):
            detail = self._expect_422(text="claim", url="http://169.254.169.254/latest/meta-data/")
        self.assertIn("private or internal", detail)
        graph.invoke.assert_not_called()

    def test_TC375_a_posting_time_that_cannot_be_read_is_refused(self):
        self.assertIn("posting time", self._expect_422(text="claim", published_at="next tuesday-ish"))


if __name__ == "__main__":
    unittest.main()
