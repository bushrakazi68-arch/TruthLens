import html
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import feedparser



# All URLs below were health-checked and returning entries.
# Removed: Reuters (feed discontinued), Associated Press (rsshub proxy 403).
# Checked and dropped for Telugu: Eenadu (redirects to a page, no feed),
# Andhra Jyothy (404), Telugu Samayam (404). Also removed: Maharashtra Times and
# BOOM Live (both now 404; BOOM Live had been silently returning nothing), and
# Loksatta (the feed answers but contains no entries).
#
# Bengali, Tamil, Kannada, Malayalam, Gujarati, Punjabi and Urdu feeds were each
# fetched and checked (answers, has entries, text is in the right script) before being
# listed. Checked and dropped: Eisamay (410), Anandabazar / Punjabi Tribune /
# Inquilab (403), Samayam Tamil and Malayalam / Dinamalar / Hindu Tamil / Vijay
# Karnataka / Prajavani / Kannada Prabha / Gujarat Samachar / Manorama (404),
# Vikatan / Dinamani / DW / Sandesh / Jagbani / BOOM Tamil (answer, no entries),
# FactCrescendo Kannada/Punjabi/Urdu and BOOM Malayalam (no such host). Kannada
# therefore has no live fact-checker feed: its claims are matched against the
# English fact-checkers and the Google Fact Check API instead.
RSS_FEEDS = {
    "BBC News": "http://feeds.bbci.co.uk/news/rss.xml",
    "WHO": "https://www.who.int/rss-feeds/news-english.xml",
    "Times of India": "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    "NDTV": "https://feeds.feedburner.com/ndtvnews-top-stories",
    "Al Jazeera": "https://www.aljazeera.com/xml/rss/all.xml",
    "The Guardian": "https://www.theguardian.com/world/rss",
    "NPR": "https://feeds.npr.org/1001/rss.xml",
    "Snopes": "https://www.snopes.com/feed/",
    "PolitiFact": "https://www.politifact.com/rss/factchecks/",
    "FactCheck": "https://www.factcheck.org/feed/",

    # ── Hindi ────────────────────────────────────────────────
    "BBC Hindi": "https://feeds.bbci.co.uk/hindi/rss.xml",
    "NDTV India": "https://feeds.feedburner.com/ndtvkhabar",
    "Amar Ujala": "https://www.amarujala.com/rss/breaking-news.xml",
    "Dainik Bhaskar": "https://www.bhaskar.com/rss-v1--category-1061.xml",
    "Aaj Tak": "https://www.aajtak.in/rssfeeds/?id=home",
    "BOOM Hindi": "https://hindi.boomlive.in/feed",
    "Vishvas News Hindi": "https://www.vishvasnews.com/feed/",
    "Alt News Hindi": "https://www.altnews.in/hindi/feed/",

    # ── Telugu ───────────────────────────────────────────────
    "BBC Telugu": "https://feeds.bbci.co.uk/telugu/rss.xml",
    "Sakshi": "https://www.sakshi.com/rss.xml",
    "TV9 Telugu": "https://tv9telugu.com/feed",
    "NTV Telugu": "https://ntvtelugu.com/feed",
    "10TV": "https://10tv.in/feed",
    "Namasthe Telangana": "https://www.ntnews.com/rss",
    "Oneindia Telugu": "https://telugu.oneindia.com/rss/telugu-news-fb.xml",
    "Newsmeter Telugu": "https://telugu.newsmeter.in/feed",
    "Factly Telugu": "https://factly.in/category/telugu/feed/",
    "Vishvas News Telugu": "https://www.vishvasnews.com/telugu/feed/",

    # ── Marathi ──────────────────────────────────────────────
    "BBC Marathi": "https://feeds.bbci.co.uk/marathi/rss.xml",
    "TV9 Marathi": "https://tv9marathi.com/feed",
    "ABP Majha": "https://marathi.abplive.com/home/feed",
    "Saam TV": "https://www.saamtv.com/feed/",
    "Maharashtra Desha": "https://www.maharashtradesha.com/feed",
    "Vishvas News Marathi": "https://www.vishvasnews.com/marathi/feed/",
    "FactCrescendo Marathi": "https://marathi.factcrescendo.com/feed/",

    # ── Bengali ──────────────────────────────────────────────
    "BBC Bengali": "https://feeds.bbci.co.uk/bengali/rss.xml",
    "ABP Ananda": "https://bengali.abplive.com/home/feed",
    "TV9 Bangla": "https://tv9bangla.com/feed",
    "FactCrescendo Bangla": "https://bangla.factcrescendo.com/feed/",
    "Newschecker Bangla": "https://newschecker.in/bn/feed",
    "BOOM Bangla": "https://bangla.boomlive.in/feed",

    # ── Tamil ────────────────────────────────────────────────
    "BBC Tamil": "https://feeds.bbci.co.uk/tamil/rss.xml",
    "Oneindia Tamil": "https://tamil.oneindia.com/rss/tamil-news-fb.xml",
    "FactCrescendo Tamil": "https://tamil.factcrescendo.com/feed/",
    "Newschecker Tamil": "https://newschecker.in/ta/feed",
    "Vishvas News Tamil": "https://www.vishvasnews.com/tamil/feed/",

    # ── Kannada ──────────────────────────────────────────────
    "Oneindia Kannada": "https://kannada.oneindia.com/rss/kannada-news-fb.xml",
    "TV9 Kannada": "https://tv9kannada.com/feed",
    "Public TV": "https://publictv.in/feed",
    "Newschecker Kannada": "https://newschecker.in/kn/feed",

    # ── Malayalam ────────────────────────────────────────────
    "Oneindia Malayalam": "https://malayalam.oneindia.com/rss/malayalam-news-fb.xml",
    "Asianet News": "https://www.asianetnews.com/rss",
    "24 News": "https://www.twentyfournews.com/feed",
    "FactCrescendo Malayalam": "https://malayalam.factcrescendo.com/feed/",
    "Newschecker Malayalam": "https://newschecker.in/ml/feed",
    "Vishvas News Malayalam": "https://www.vishvasnews.com/malayalam/feed/",

    # ── Gujarati ─────────────────────────────────────────────
    "BBC Gujarati": "https://feeds.bbci.co.uk/gujarati/rss.xml",
    "ABP Asmita": "https://gujarati.abplive.com/home/feed",
    "TV9 Gujarati": "https://tv9gujarati.com/feed",
    "FactCrescendo Gujarati": "https://gujarati.factcrescendo.com/feed/",
    "Vishvas News Gujarati": "https://www.vishvasnews.com/gujarati/feed/",
    "Newschecker Gujarati": "https://newschecker.in/gu/feed",

    # ── Punjabi ──────────────────────────────────────────────
    "BBC Punjabi": "https://feeds.bbci.co.uk/punjabi/rss.xml",
    "ABP Sanjha": "https://punjabi.abplive.com/home/feed",
    "Newschecker Punjabi": "https://newschecker.in/pa/feed",
    "Vishvas News Punjabi": "https://www.vishvasnews.com/punjabi/feed/",

    # ── Urdu ─────────────────────────────────────────────────
    "BBC Urdu": "https://feeds.bbci.co.uk/urdu/rss.xml",
    "Siasat Urdu": "https://urdu.siasat.com/feed/",
    "Newschecker Urdu": "https://newschecker.in/ur/feed",
    "Vishvas News Urdu": "https://www.vishvasnews.com/urdu/feed/",

    # ── Indian fact-checkers (English) ───────────────────────
    "Factly": "https://factly.in/feed/",
    "Full Fact": "https://fullfact.org/feed/all/",
}

# Which language each non-English feed is written in. A feed not listed here is
# English. A pull only downloads the feeds of the languages it is covering, so
# adding languages does not make a pull heavier.
_FEED_NAMES_BY_LANGUAGE = {
    "hi": ["BBC Hindi", "NDTV India", "Amar Ujala", "Dainik Bhaskar", "Aaj Tak",
           "BOOM Hindi", "Vishvas News Hindi", "Alt News Hindi"],
    "te": ["BBC Telugu", "Sakshi", "TV9 Telugu", "NTV Telugu", "10TV",
           "Namasthe Telangana", "Oneindia Telugu", "Newsmeter Telugu",
           "Factly Telugu", "Vishvas News Telugu"],
    "mr": ["BBC Marathi", "TV9 Marathi", "ABP Majha", "Saam TV", "Maharashtra Desha",
           "Vishvas News Marathi", "FactCrescendo Marathi"],
    "bn": ["BBC Bengali", "ABP Ananda", "TV9 Bangla", "FactCrescendo Bangla",
           "Newschecker Bangla", "BOOM Bangla"],
    "ta": ["BBC Tamil", "Oneindia Tamil", "FactCrescendo Tamil", "Newschecker Tamil",
           "Vishvas News Tamil"],
    "kn": ["Oneindia Kannada", "TV9 Kannada", "Public TV", "Newschecker Kannada"],
    "ml": ["Oneindia Malayalam", "Asianet News", "24 News", "FactCrescendo Malayalam",
           "Newschecker Malayalam", "Vishvas News Malayalam"],
    "gu": ["BBC Gujarati", "ABP Asmita", "TV9 Gujarati", "FactCrescendo Gujarati",
           "Vishvas News Gujarati", "Newschecker Gujarati"],
    "pa": ["BBC Punjabi", "ABP Sanjha", "Newschecker Punjabi", "Vishvas News Punjabi"],
    "ur": ["BBC Urdu", "Siasat Urdu", "Newschecker Urdu", "Vishvas News Urdu"],
}
FEED_LANGUAGE = {
    name: lang for lang, names in _FEED_NAMES_BY_LANGUAGE.items() for name in names
}


def feed_language(name: str) -> str:
    return FEED_LANGUAGE.get(name, "en")


def feeds_for_languages(languages) -> dict[str, str]:
    """The subset of RSS_FEEDS written in any of `languages` (all feeds if None)."""
    if languages is None:
        return dict(RSS_FEEDS)
    wanted = set(languages)
    return {n: u for n, u in RSS_FEEDS.items() if feed_language(n) in wanted}

# Script alone cannot tell Hindi from Marathi (both are Devanagari), so the
# Marathi feeds say so. Everything else is decided by the text itself.
FEED_LANGUAGE_HINT = {
    "BBC Marathi": "mr",
    "TV9 Marathi": "mr",
    "ABP Majha": "mr",
    "Saam TV": "mr",
    "Maharashtra Desha": "mr",
    "Vishvas News Marathi": "mr",
    "FactCrescendo Marathi": "mr",
    # Arabic script alone cannot tell Urdu from Arabic or Persian; these feeds are Urdu.
    "BBC Urdu": "ur",
    "Siasat Urdu": "ur",
    "Newschecker Urdu": "ur",
    "Vishvas News Urdu": "ur",
}

# Several Indian publishers (BOOM Hindi, Newsmeter) answer 403 to unusual or
# library User-Agents. This exact string was checked against them; a variant
# with a "+feed-reader" suffix was refused.
_USER_AGENT = "Mozilla/5.0 (compatible; TruthLens/1.0)"
_FETCH_TIMEOUT_S = 12
_MAX_WORKERS = 8


_TAG = re.compile(r"<[^>]*>")


def _plain(markup: str) -> str:
    """Feed titles and summaries often carry HTML (<p>, <span>) and entities
    (&#039;). Left in, that markup lands in the model prompt and in the claim
    text. Several Telugu feeds also repeat the headline inside the summary."""
    return re.sub(r"\s+", " ", html.unescape(_TAG.sub(" ", markup or ""))).strip()


def _download(feed_url: str) -> bytes:
    """Fetch a feed with a hard timeout. feedparser alone has none, so one
    stalled publisher could otherwise hang the whole pull."""
    req = urllib.request.Request(feed_url, headers={"User-Agent": _USER_AGENT})
    with urllib.request.urlopen(req, timeout=_FETCH_TIMEOUT_S) as resp:
        return resp.read()


def _fetch_one(source_name: str, feed_url: str, max_per_feed: int) -> list[dict]:
    """One feed -> post dicts. Never raises: a broken feed yields []."""
    try:
        feed = feedparser.parse(_download(feed_url))
        posts = []

        for entry in feed.entries[:max_per_feed]:
            title = _plain(entry.get("title", ""))
            summary = _plain(entry.get("summary", ""))
            link = entry.get("link", "")

            if not title:
                continue

            # Skip a summary that only repeats the headline.
            if summary and not summary.startswith(title):
                text = f"{title}. {summary[:300]}"
            else:
                text = title

            published_at = ""
            if hasattr(entry, "published"):
                published_at = entry.published

            post = {
                "text": text,
                "source": source_name,
                "platform": "rss",
                "url": link,
                "author": source_name,
                "published_at": published_at,
            }
            hint = FEED_LANGUAGE_HINT.get(source_name)
            if hint:
                post["language_hint"] = hint
            posts.append(post)

        return posts

    except Exception as e:
        print(f"RSS error for '{source_name}': {e}")
        return []


def fetch_rss_articles(max_per_feed: int = 5, languages=None) -> list[dict]:
    """
    Fetch articles from RSS feeds of trusted news sources
    and fact checking websites.
    Returns a list of post dicts ready for the pipeline.

    `languages` limits the download to the feeds written in those languages
    (a pull that covers four languages does not fetch the other seven); None
    means every feed.

    Feeds are fetched in parallel (30+ sequential fetches would make PULL LIVE
    crawl) and one failing feed never affects the others.
    """
    feeds = feeds_for_languages(languages)

    with ThreadPoolExecutor(max_workers=_MAX_WORKERS) as pool:
        results = list(pool.map(
            lambda item: _fetch_one(item[0], item[1], max_per_feed),
            feeds.items(),
        ))

    all_articles = [post for posts in results for post in posts]
    print(f"RSS: fetched {len(all_articles)} articles from {len(feeds)} feeds")
    return all_articles
