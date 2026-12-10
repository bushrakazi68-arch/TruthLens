"""
Find where else a claim has been seen online, so the Origin Tracer can name the
earliest source it can find.

A claim that comes from a bulk pull already carries several outlets, because the
same story arrives from several feeds. A claim a person injects arrives from one
place at most, so on its own it can never show a chain. This module searches the
open web (news feeds, YouTube, GDELT, NewsAPI) for other posts that say the same
thing, with their platform, outlet and time.

What it is and is not:

* These are *sightings of the claim*: places that carried it. They are the claims
  side of TruthLens and are unvetted by design. They are never evidence for or
  against the claim - fact-checkers are filtered out here, and evidence comes
  only from vetted sources (see evidence_fetcher.py).
* "Earliest" means the earliest sighting that was found in the sources searched,
  not proof of the true origin. The summary says so.

Every source is isolated and time-boxed; one failing never stops the others.
"""

import json
import os
import re
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from ingestion import evidence_fetcher as ef
from ingestion.link_probe import fetch, to_iso


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except ValueError:
        return default


def enabled() -> bool:
    return os.getenv("SIGHTING_SEARCH", "1") != "0"


SIGHTING_DAYS = _env_int("SIGHTING_DAYS", 30)                 # how far back to look
SIGHTING_TIMEOUT_S = _env_float("SIGHTING_TIMEOUT_S", 20.0)    # whole search
MAX_SIGHTINGS = _env_int("SIGHTING_MAX", 8)
MIN_COVERAGE = _env_float("SIGHTING_MIN_COVERAGE", 0.45)
MIN_SHARED = 3

# Ordinary news by language: where a story is likely to be carried. (These are
# claim-side sources; none of them is ever used as evidence.)
NEWS_FEEDS = {
    "en": ["BBC News", "Times of India", "NDTV", "Al Jazeera", "The Guardian", "NPR"],
    "hi": ["BBC Hindi", "NDTV India", "Amar Ujala", "Dainik Bhaskar", "Aaj Tak"],
    "te": ["BBC Telugu", "Sakshi", "TV9 Telugu", "NTV Telugu", "10TV", "Namasthe Telangana", "Oneindia Telugu"],
    "mr": ["BBC Marathi", "TV9 Marathi", "ABP Majha", "Saam TV", "Maharashtra Desha"],
    "bn": ["BBC Bengali", "ABP Ananda", "TV9 Bangla"],
    "ta": ["BBC Tamil", "Oneindia Tamil"],
    "kn": ["Oneindia Kannada", "TV9 Kannada", "Public TV"],
    "ml": ["Oneindia Malayalam", "Asianet News", "24 News"],
    "gu": ["BBC Gujarati", "ABP Asmita", "TV9 Gujarati"],
    "pa": ["BBC Punjabi", "ABP Sanjha"],
    "ur": ["BBC Urdu", "Siasat Urdu"],
}

# A fact-check *about* a claim is not a place the claim came from.
_FACT_CHECKERS = (
    "factly", "boom", "alt news", "altnews", "vishvas", "newsmeter", "factcrescendo", "fact crescendo",
    "snopes", "politifact", "factcheck", "fact check", "full fact", "afp fact", "logically", "newschecker",
    "the quint webqoof", "webqoof", "reuters fact", "ap fact", "fact-check", "factchecker",
    "विश्वास न्यूज", "ఫ్యాక్ట్",
)
_DEBUNK_TITLE = re.compile(
    r"fact[\s-]?check|debunk|fake news|is fake|is false|\bhoax\b|misleading|फैक्ट\s?चेक|फॅक्ट\s?चेक|"
    r"ఫ్యాక్ట్\s?చెక్|वायरल दावा|fact crescendo", re.I)


def _is_fact_check(publisher: str, title: str) -> bool:
    p = (publisher or "").lower().strip()
    return p in ("who", "world health organization") or any(f in p for f in _FACT_CHECKERS) or bool(_DEBUNK_TITLE.search(title or ""))


@dataclass
class Sightings:
    items: list = field(default_factory=list)    # dicts: outlet, platform, url, published_at, title, via
    counts: dict = field(default_factory=dict)   # via -> kept
    errors: list = field(default_factory=list)
    searched: list = field(default_factory=list)
    elapsed_s: float = 0.0


# ─── the sources ─────────────────────────────────────────────

def _query_words(claim_kw: set[str], limit: int = 8) -> list[str]:
    """The most distinctive words of a claim (longest first - names and places), for search boxes."""
    latin = sorted((w for w in claim_kw if w.isascii()), key=lambda w: (-len(w), w))
    return latin[:limit]


def rss_sightings(language: str) -> list[dict]:
    names = list(NEWS_FEEDS.get(language, [])) + (NEWS_FEEDS["en"] if language != "en" else [])
    seen, feeds = set(), []
    for n in names:
        if n not in seen:
            seen.add(n)
            feeds.append(n)
    with ThreadPoolExecutor(max_workers=8) as pool:
        batches = list(pool.map(ef._feed_entries, feeds))
    out = []
    for name, entries in zip(feeds, batches):
        for e in entries:
            out.append({
                "text": e.get("text", ""), "title": (e.get("text", "") or "")[:160], "publisher": name,
                "url": e.get("url", ""), "published": to_iso(e.get("published_at", "")),
                "language": e.get("language_hint") or ("en" if name in NEWS_FEEDS["en"] else language),
                "platform": "rss", "via": "rss",
            })
    return out


def youtube_sightings(claim_kw: set[str], original: str, language: str) -> list[dict]:
    key = os.getenv("YOUTUBE_API_KEY", "")
    if not key:
        return []
    queries = []
    if language != "en" and original.strip():
        queries.append(" ".join(re.findall(r"\S+", original)[:10]))     # the post's own words
    queries.append(" ".join(_query_words(claim_kw, 7)))
    after = (datetime.now(timezone.utc) - timedelta(days=SIGHTING_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = []
    for q in [q for q in queries if q.strip()]:
        url = "https://www.googleapis.com/youtube/v3/search?" + urllib.parse.urlencode({
            "part": "snippet", "type": "video", "q": q, "maxResults": 15, "order": "relevance",
            "publishedAfter": after, "key": key})
        _, _, body = fetch(url, timeout=10)
        for it in json.loads(body).get("items", []):
            sn, vid = it.get("snippet", {}), (it.get("id") or {}).get("videoId")
            if not vid:
                continue
            title = sn.get("title", "")
            out.append({
                "text": f"{title}. {sn.get('description', '')}", "title": title,
                "publisher": sn.get("channelTitle", "") or "YouTube",
                "url": f"https://www.youtube.com/watch?v={vid}", "published": to_iso(sn.get("publishedAt")),
                "language": language if language != "en" else "en", "platform": "youtube", "via": "youtube",
            })
    return out


def gdelt_sightings(claim_kw: set[str]) -> list[dict]:
    words = _query_words(claim_kw, 5)
    if len(words) < 2:
        return []
    url = "https://api.gdeltproject.org/api/v2/doc/doc?" + urllib.parse.urlencode({
        "query": " ".join(words), "mode": "artlist", "format": "json", "maxrecords": 20,
        "sort": "dateasc", "timespan": f"{min(SIGHTING_DAYS, 90)}days"})
    _, _, body = fetch(url, timeout=12)
    try:
        arts = json.loads(body).get("articles", [])
    except ValueError:
        raise RuntimeError("GDELT is busy right now")
    return [{
        "text": a.get("title", ""), "title": a.get("title", ""), "publisher": a.get("domain", ""),
        "url": a.get("url", ""), "published": to_iso(a.get("seendate")), "language": "en",
        "platform": "news", "via": "gdelt",
    } for a in arts]


_newsapi_blocked_until = 0.0


def newsapi_sightings(claim_kw: set[str]) -> list[dict]:
    """English-only, and NewsAPI's free plan is tiny: back off for an hour once it says no."""
    global _newsapi_blocked_until
    key = os.getenv("NEWS_API_KEY", "")
    words = _query_words(claim_kw, 6)
    if not key or len(words) < 2 or time.monotonic() < _newsapi_blocked_until:
        return []
    frm = (datetime.now(timezone.utc) - timedelta(days=min(SIGHTING_DAYS, 29))).strftime("%Y-%m-%dT%H:%M:%S")
    url = "https://newsapi.org/v2/everything?" + urllib.parse.urlencode({
        "q": " ".join(words), "language": "en", "sortBy": "publishedAt", "pageSize": 20, "from": frm})
    try:
        _, _, body = fetch(url, timeout=10)
    except Exception as e:
        if "429" in str(e):
            _newsapi_blocked_until = time.monotonic() + 3600
            raise RuntimeError("NewsAPI limit reached for now")
        raise
    data = json.loads(body)
    if data.get("status") != "ok":
        if data.get("code") == "rateLimited":
            _newsapi_blocked_until = time.monotonic() + 3600
        raise RuntimeError(data.get("message", "NewsAPI refused the request")[:80])
    return [{
        "text": f"{a.get('title', '')}. {a.get('description', '') or ''}", "title": a.get("title", ""),
        "publisher": (a.get("source") or {}).get("name", "") or "NewsAPI",
        "url": a.get("url", ""), "published": to_iso(a.get("publishedAt")), "language": "en",
        "platform": "news", "via": "newsapi",
    } for a in data.get("articles", [])]


# ─── choosing ────────────────────────────────────────────────

def _matches(c: dict) -> bool:
    needed = 2 if c.get("query_size", 0) <= 4 else MIN_SHARED
    return c["coverage"] >= MIN_COVERAGE and len(c["shared"]) >= needed


def choose(claim: str, original: str, candidates: list[dict], exclude_urls=None) -> list[dict]:
    """Keep candidates that carry this claim: not fact-checks, not the post itself, no duplicates."""
    skip = {(u or "").strip().rstrip("/").lower() for u in (exclude_urls or ()) if u}
    pool = []
    for c in candidates:
        url = (c.get("url") or "").strip()
        if not url or url.rstrip("/").lower() in skip or _is_fact_check(c.get("publisher", ""), c.get("title", "")):
            continue
        pool.append(c)
    ranked = ef.rank_candidates(ef.keywords(claim), ef.keywords(original) if original else set(), pool)
    out, seen = [], set()
    for c in ranked:
        if not _matches(c):
            continue
        key = c["url"].rstrip("/").lower()
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "outlet": c.get("publisher") or "unknown source", "platform": c.get("platform") or "news",
            "url": c["url"], "published_at": c.get("published") or "", "title": (c.get("title") or "")[:160],
            "via": c.get("via", ""), "coverage": c["coverage"],
        })
        if len(out) >= MAX_SIGHTINGS:
            break
    return out


def find_sightings(claim: str, original: str = "", language: str = "en", *, exclude_urls=None) -> Sightings:
    """Search for other places that carried this claim. Never raises."""
    result = Sightings()
    if not enabled():
        return result
    started = time.perf_counter()
    claim_kw = ef.keywords(claim)
    jobs = {
        "rss": lambda: rss_sightings(language),
        "youtube": lambda: youtube_sightings(claim_kw, original, language),
        "gdelt": lambda: gdelt_sightings(claim_kw),
        "newsapi": lambda: newsapi_sightings(claim_kw),
    }
    pool = ThreadPoolExecutor(max_workers=len(jobs))        # not a `with`: don't wait for a stuck source
    futures = {name: pool.submit(fn) for name, fn in jobs.items()}
    candidates: list[dict] = []
    deadline = started + SIGHTING_TIMEOUT_S
    for name, fut in futures.items():
        try:
            got = fut.result(timeout=max(0.1, deadline - time.perf_counter()))
            candidates.extend(got)
            result.searched.append(name)
        except FutureTimeout:
            result.errors.append(f"{name}: timed out")
        except Exception as e:
            result.errors.append(f"{name}: {str(e)[:100]}")
    pool.shutdown(wait=False)

    result.items = choose(claim, original, candidates, exclude_urls)
    for it in result.items:
        result.counts[it["via"]] = result.counts.get(it["via"], 0) + 1
    result.elapsed_s = round(time.perf_counter() - started, 2)
    return result
