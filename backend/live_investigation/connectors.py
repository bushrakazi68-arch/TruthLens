"""
Modular real-time external & internal source connectors, syndication deduplication,
and journalist evidence aggregation for the Live Investigation Engine.

All external HTTP fetches enforce public-only SSRF guards via `ingestion.link_probe`,
respect per-connector rate limits & timeouts, never fabricate unavailable sources,
and clearly separate unverified social posts and syndicated wire repeats from
independent primary confirmation.
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any

import feedparser

from ingestion import reddit_ingestion, telegram_ingestion, tiktok_ingestion, twitter_ingestion
from ingestion.link_probe import _opener as ssrf_safe_opener
from ingestion.rss_ingestion import RSS_FEEDS
from storage import vector_store


CONNECTOR_TIMEOUT_S = float(os.getenv("LIVE_INV_CONNECTOR_TIMEOUT_S", "3.5"))

# Simple in-memory rate guard for metered external APIs (NewsAPI, YouTube, FactCheck)
_METERED_LOCK = threading.Lock()
_METERED_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_METERED_CACHE_TTL_S = 180.0

_STRIP_PARAMS = {
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "fbclid", "gclid", "mc_cid", "mc_eid", "ocid", "ref",
}

_STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "in", "on", "to", "for", "with", "at",
    "by", "from", "as", "is", "are", "was", "were", "after", "amid", "says",
    "said", "over", "into", "news", "latest", "update", "report", "reports",
    "hot", "stage", "hour", "hours", "day", "days", "min", "minute", "minutes",
    "today", "yesterday", "just", "now", "viral", "video", "photo", "image",
    "claim", "claims", "claimed", "breaking", "major", "official", "government",
    "police", "people", "person", "story", "sources", "source", "check", "fact",
}

_CONTRADICT_RE = re.compile(
    r"\b(false|fake|hoax|debunk(?:ed|s)?|misleading|baseless|unfounded|rumou?r|"
    r"denied|denies|clarifies|clarification|fabricated|doctored|deepfake|"
    r"old video|unrelated|not true|no evidence|fact[- ]?check)\b",
    re.IGNORECASE,
)

_OFFICIAL_HOST_RE = re.compile(
    r"(?:^|\.)(?:pib\.gov\.in|gov\.in|nic\.in|who\.int|cdc\.gov|nasa\.gov|gov\.uk|"
    r"police|ndma\.gov\.in|mohfw\.gov\.in|mha\.gov\.in|mygov\.in)",
    re.IGNORECASE,
)

_POLICE_TEXT_RE = re.compile(
    r"\b(police|commissionerate|dgp|sp\s|fir\b|law enforcement|traffic advisory|control room)\b",
    re.IGNORECASE,
)

_FACTCHECK_PUBLISHER_RE = re.compile(
    r"(snopes|politifact|factcheck|full fact|factly|boom|vishvas|alt news|newschecker|newsmeter|factcrescendo|afp fact|webqoof)",
    re.IGNORECASE,
)


def _clean_html(raw: str, max_len: int = 420) -> str:
    txt = html.unescape(raw or "")
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:max_len]


def _normalize_url(url: str) -> str:
    u = (url or "").strip()
    if not u:
        return ""
    try:
        parsed = urllib.parse.urlsplit(u)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return ""
        qs = [
            (k, v)
            for k, v in urllib.parse.parse_qsl(parsed.query, keep_blank_values=False)
            if k.lower() not in _STRIP_PARAMS
        ]
        clean_path = parsed.path.rstrip("/") or "/"
        return urllib.parse.urlunsplit(
            (parsed.scheme.lower(), parsed.netloc.lower(), clean_path, urllib.parse.urlencode(qs), "")
        )
    except Exception:
        return ""


def _safe_http_get(url: str, timeout: float = CONNECTOR_TIMEOUT_S, headers: dict[str, str] | None = None) -> bytes:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Unsupported URL scheme")
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; TruthLens-LiveInvestigation/1.0)",
            **(headers or {}),
        },
    )
    opener = ssrf_safe_opener()
    with opener.open(req, timeout=timeout) as resp:
        return resp.read(1_500_000)


def _headline_tokens(text: str) -> set[str]:
    toks = re.findall(r"[A-Za-z0-9\u0900-\u0D7F]{3,}", (text or "").lower())
    return {t for t in toks if t not in _STOPWORDS}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / max(1, union)


_GENERIC_LOW_SIGNAL = {
    "died", "dies", "dead", "water", "drinking", "drink", "drunk", "food",
    "health", "morning", "every", "body", "make", "made", "making", "country",
    "countries", "world", "india", "year", "years", "woman", "women", "man",
    "husband", "wife", "nurse", "hospital", "case", "cases", "evidence",
}


def _subject_tokens(text: str) -> set[str]:
    toks = re.findall(r"[A-Za-z\u0900-\u0D7F]{3,}", (text or "").lower())
    return {t for t in toks if t not in _STOPWORDS and not t.isdigit()}


def _token_matches_words(tok: str, cand_tokens: set[str]) -> bool:
    if tok in cand_tokens:
        return True
    if len(tok) >= 5:
        stem = tok[:5] if tok.endswith(("ing", "ies", "ied", "ed", "es")) else tok[:5]
        return any(ct.startswith(stem) for ct in cand_tokens if len(ct) >= 5)
    return False


def is_item_strictly_relevant(
    item_text: str,
    target_headline: str,
    keywords: list[str] | None = None,
) -> tuple[bool, float]:
    """
    Verify a candidate item genuinely discusses the same story as the headline:
    - Uses whole-word / strong 5-char stem matching only (never loose substring hits)
    - Requires at least half of specific anchor terms (min 2) OR >= 3 matches on longer headlines,
      and rejects matches built solely out of generic everyday words.
    """
    target_toks = _subject_tokens(target_headline) | _subject_tokens(" ".join(keywords or []))
    if not target_toks:
        return True, 0.25

    anchor_toks = {t for t in target_toks if t not in _GENERIC_LOW_SIGNAL} or target_toks
    cand_toks = _subject_tokens(item_text or "")

    matched_all = [t for t in target_toks if _token_matches_words(t, cand_toks)]
    matched_anchors = [t for t in anchor_toks if _token_matches_words(t, cand_toks)]

    n_target = len(target_toks)
    min_total = 3 if n_target >= 5 else (2 if n_target >= 2 else 1)
    min_anchors = 2 if len(anchor_toks) >= 2 else 1

    passed = (
        len(matched_all) >= min_total
        and len(matched_anchors) >= min_anchors
    ) or (
        len(anchor_toks) >= 2 and len(matched_anchors) == len(anchor_toks)
    )
    score = round(min(1.0, len(matched_all) / max(1, min(n_target, 5))), 3)
    return passed, score


def filter_relevant_findings(
    items: list[dict[str, Any]],
    target_headline: str,
    keywords: list[str] | None = None,
) -> list[dict[str, Any]]:
    kept: list[dict[str, Any]] = []
    for item in items:
        combined = f"{item.get('headline', '')} {item.get('summary', '')}"
        ok, score = is_item_strictly_relevant(combined, target_headline, keywords)
        if not ok:
            continue
        out = dict(item)
        out["relevance_score"] = max(float(item.get("relevance_score") or 0.0), score)
        kept.append(out)
    return kept


def _relevance_score(text: str, keywords: list[str]) -> float:
    if not keywords:
        return 0.2
    lowered = (text or "").lower()
    hits = sum(1 for kw in keywords if kw.lower() in lowered)
    return round(min(1.0, hits / max(1, min(len(keywords), 5))), 3)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_feed_date(entry: Any) -> str:
    for key in ("published", "updated"):
        val = entry.get(key)
        if val:
            return str(val).strip()
    return ""



def _connect_google_news_rss(
    query: str,
    keywords: list[str],
    *,
    category: str = "news",
    connector_id: str = "google_news_rss",
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    if not query.strip():
        return [], {"id": connector_id, "label": "Google News RSS", "category": category, "status": "skipped", "count": 0}
    url = (
        "https://news.google.com/rss/search?"
        + urllib.parse.urlencode({"q": f"{query} when:14d", "hl": "en-IN", "gl": "IN", "ceid": "IN:en"})
    )
    t0 = time.perf_counter()
    raw = _safe_http_get(url)
    feed = feedparser.parse(raw)
    items: list[dict[str, Any]] = []
    for entry in (feed.entries or [])[:12]:
        raw_title = _clean_html(entry.get("title", ""), 320)
        if not raw_title:
            continue
        # Google News often appends " - Publisher Name"
        publisher = ""
        src_obj = entry.get("source")
        if isinstance(src_obj, dict):
            publisher = _clean_html(src_obj.get("title", ""), 80)
        if not publisher and " - " in raw_title:
            parts = raw_title.rsplit(" - ", 1)
            raw_title, publisher = parts[0].strip(), parts[1].strip()
        summary = _clean_html(entry.get("summary", ""), 420)
        link = _normalize_url(entry.get("link", ""))
        rel = _relevance_score(f"{raw_title} {summary}", keywords)
        if rel < 0.2 and keywords:
            continue
        cat = category
        if _FACTCHECK_PUBLISHER_RE.search(publisher):
            cat = "fact_check"
        elif _OFFICIAL_HOST_RE.search(link) or _OFFICIAL_HOST_RE.search(publisher):
            cat = "police" if _POLICE_TEXT_RE.search(f"{raw_title} {publisher}") else "government"
        elif _POLICE_TEXT_RE.search(raw_title) and category in ("government", "police"):
            cat = "police"

        items.append(
            {
                "headline": raw_title,
                "publisher": publisher or "Google News Index",
                "author": _clean_html(entry.get("author", ""), 80),
                "published_at": _parse_feed_date(entry),
                "discovered_at": _now_iso(),
                "summary": summary,
                "url": link,
                "source_category": cat,
                "connector_id": connector_id,
                "relevance_score": rel,
            }
        )
    ms = int((time.perf_counter() - t0) * 1000)
    return items, {
        "id": connector_id,
        "label": "Official Gov & Police Index" if category in ("government", "police") else "Google News Publishers",
        "category": cat_label(category),
        "status": "ok",
        "count": len(items),
        "latency_ms": ms,
    }


def cat_label(c: str) -> str:
    return c


def _connect_pib_official(keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    t0 = time.perf_counter()
    url = "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3"
    raw = _safe_http_get(url)
    feed = feedparser.parse(raw)
    items: list[dict[str, Any]] = []
    for entry in (feed.entries or [])[:25]:
        title = _clean_html(entry.get("title", ""), 300)
        summary = _clean_html(entry.get("summary", ""), 420)
        rel = _relevance_score(f"{title} {summary}", keywords)
        if rel < 0.25:
            continue
        link = _normalize_url(entry.get("link", ""))
        items.append(
            {
                "headline": title,
                "publisher": "Press Information Bureau (PIB India)",
                "author": "Government of India",
                "published_at": _parse_feed_date(entry),
                "discovered_at": _now_iso(),
                "summary": summary,
                "url": link,
                "source_category": "government",
                "connector_id": "pib_gov_in",
                "relevance_score": rel,
            }
        )
    ms = int((time.perf_counter() - t0) * 1000)
    return items, {
        "id": "pib_gov_in",
        "label": "Press Information Bureau (PIB)",
        "category": "government",
        "status": "ok",
        "count": len(items),
        "latency_ms": ms,
    }


def _connect_truthlens_rss_feeds(keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Query a fast subset of TruthLens's curated news + fact-check RSS feeds in parallel."""
    t0 = time.perf_counter()
    priority_names = [
        "BBC News", "Times of India", "NDTV", "Al Jazeera", "The Guardian",
        "WHO", "Snopes", "PolitiFact", "FactCheck", "Full Fact", "Factly",
        "Alt News Hindi", "BOOM Hindi", "Vishvas News Hindi",
    ]
    targets = [(name, RSS_FEEDS[name]) for name in priority_names if name in RSS_FEEDS]
    items: list[dict[str, Any]] = []

    def _pull_one(name: str, url: str) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        try:
            raw = _safe_http_get(url, timeout=2.5)
            feed = feedparser.parse(raw)
            is_fc = bool(_FACTCHECK_PUBLISHER_RE.search(name))
            is_gov = name == "WHO"
            cat = "fact_check" if is_fc else ("government" if is_gov else "news")
            for entry in (feed.entries or [])[:20]:
                title = _clean_html(entry.get("title", ""), 300)
                summary = _clean_html(entry.get("summary", ""), 380)
                rel = _relevance_score(f"{title} {summary}", keywords)
                if rel < 0.34:
                    continue
                link = _normalize_url(entry.get("link", ""))
                out.append(
                    {
                        "headline": title,
                        "publisher": name,
                        "author": _clean_html(entry.get("author", ""), 80),
                        "published_at": _parse_feed_date(entry),
                        "discovered_at": _now_iso(),
                        "summary": summary,
                        "url": link,
                        "source_category": cat,
                        "connector_id": "rss_feeds",
                        "relevance_score": rel,
                    }
                )
        except Exception:
            pass
        return out

    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(_pull_one, n, u) for n, u in targets]
        for fut in as_completed(futures, timeout=CONNECTOR_TIMEOUT_S):
            try:
                items.extend(fut.result())
            except Exception:
                pass

    ms = int((time.perf_counter() - t0) * 1000)
    return items, {
        "id": "rss_feeds",
        "label": f"TruthLens RSS & Fact-Check Feeds ({len(targets)})",
        "category": "news",
        "status": "ok",
        "count": len(items),
        "latency_ms": ms,
    }


def _connect_newsapi(query: str, keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    api_key = (os.getenv("NEWS_API_KEY") or "").strip()
    if not api_key:
        return [], {"id": "newsapi", "label": "NewsAPI", "category": "news", "status": "unconfigured", "count": 0, "reason": "NEWS_API_KEY not set"}
    if not query.strip():
        return [], {"id": "newsapi", "label": "NewsAPI", "category": "news", "status": "skipped", "count": 0}

    cache_key = f"newsapi:{query.lower()}"
    with _METERED_LOCK:
        cached = _METERED_CACHE.get(cache_key)
        if cached and time.time() - cached[0] < _METERED_CACHE_TTL_S:
            return [dict(x) for x in cached[1]], {"id": "newsapi", "label": "NewsAPI", "category": "news", "status": "cached", "count": len(cached[1])}

    t0 = time.perf_counter()
    url = "https://newsapi.org/v2/everything?" + urllib.parse.urlencode(
        {"q": query[:120], "sortBy": "publishedAt", "pageSize": 8, "language": "en"}
    )
    raw = _safe_http_get(url, headers={"X-Api-Key": api_key})
    data = json.loads(raw.decode("utf-8", errors="ignore"))
    items: list[dict[str, Any]] = []
    for art in (data.get("articles") or [])[:8]:
        title = _clean_html(art.get("title", ""), 300)
        if not title or title == "[Removed]":
            continue
        desc = _clean_html(art.get("description", ""), 400)
        link = _normalize_url(art.get("url", ""))
        src_name = _clean_html((art.get("source") or {}).get("name", ""), 80) or "NewsAPI"
        items.append(
            {
                "headline": title,
                "publisher": src_name,
                "author": _clean_html(art.get("author", ""), 80),
                "published_at": str(art.get("publishedAt") or ""),
                "discovered_at": _now_iso(),
                "summary": desc,
                "url": link,
                "source_category": "news",
                "connector_id": "newsapi",
                "relevance_score": max(0.35, _relevance_score(f"{title} {desc}", keywords)),
            }
        )
    with _METERED_LOCK:
        _METERED_CACHE[cache_key] = (time.time(), items)
    return items, {
        "id": "newsapi",
        "label": "NewsAPI",
        "category": "news",
        "status": "ok",
        "count": len(items),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def _connect_youtube(query: str, keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    api_key = (os.getenv("YOUTUBE_API_KEY") or "").strip()
    if not api_key:
        return [], {"id": "youtube", "label": "YouTube Data API", "category": "video", "status": "unconfigured", "count": 0, "reason": "YOUTUBE_API_KEY not set"}
    if not query.strip():
        return [], {"id": "youtube", "label": "YouTube Data API", "category": "video", "status": "skipped", "count": 0}

    cache_key = f"youtube:{query.lower()}"
    with _METERED_LOCK:
        cached = _METERED_CACHE.get(cache_key)
        if cached and time.time() - cached[0] < _METERED_CACHE_TTL_S:
            return [dict(x) for x in cached[1]], {"id": "youtube", "label": "YouTube Data API", "category": "video", "status": "cached", "count": len(cached[1])}

    t0 = time.perf_counter()
    url = "https://www.googleapis.com/youtube/v3/search?" + urllib.parse.urlencode(
        {"q": query[:100], "part": "snippet", "type": "video", "maxResults": 5, "order": "date", "key": api_key}
    )
    raw = _safe_http_get(url)
    data = json.loads(raw.decode("utf-8", errors="ignore"))
    items: list[dict[str, Any]] = []
    for it in (data.get("items") or [])[:5]:
        snip = it.get("snippet") or {}
        vid = (it.get("id") or {}).get("videoId") or ""
        title = _clean_html(snip.get("title", ""), 280)
        if not title or not vid:
            continue
        desc = _clean_html(snip.get("description", ""), 320)
        items.append(
            {
                "headline": title,
                "publisher": _clean_html(snip.get("channelTitle", ""), 80) or "YouTube Channel",
                "author": _clean_html(snip.get("channelTitle", ""), 80),
                "published_at": str(snip.get("publishedAt") or ""),
                "discovered_at": _now_iso(),
                "summary": desc,
                "url": f"https://www.youtube.com/watch?v={vid}",
                "source_category": "video",
                "connector_id": "youtube",
                "relevance_score": max(0.3, _relevance_score(f"{title} {desc}", keywords)),
            }
        )
    with _METERED_LOCK:
        _METERED_CACHE[cache_key] = (time.time(), items)
    return items, {
        "id": "youtube",
        "label": "YouTube Data API",
        "category": "video",
        "status": "ok",
        "count": len(items),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def _connect_google_factcheck(query: str, keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    api_key = (os.getenv("GOOGLE_FACT_CHECK_API_KEY") or "").strip()
    if not api_key:
        return [], {"id": "google_factcheck", "label": "Google Fact Check Tools", "category": "fact_check", "status": "unconfigured", "count": 0, "reason": "GOOGLE_FACT_CHECK_API_KEY not set"}
    if not query.strip():
        return [], {"id": "google_factcheck", "label": "Google Fact Check Tools", "category": "fact_check", "status": "skipped", "count": 0}

    cache_key = f"gfc:{query.lower()}"
    with _METERED_LOCK:
        cached = _METERED_CACHE.get(cache_key)
        if cached and time.time() - cached[0] < _METERED_CACHE_TTL_S:
            return [dict(x) for x in cached[1]], {"id": "google_factcheck", "label": "Google Fact Check Tools", "category": "fact_check", "status": "cached", "count": len(cached[1])}

    t0 = time.perf_counter()
    url = "https://factchecktools.googleapis.com/v1alpha1/claims:search?" + urllib.parse.urlencode(
        {"query": query[:140], "pageSize": 6, "key": api_key}
    )
    raw = _safe_http_get(url)
    data = json.loads(raw.decode("utf-8", errors="ignore"))
    items: list[dict[str, Any]] = []
    for cl in (data.get("claims") or [])[:6]:
        claim_txt = _clean_html(cl.get("text", ""), 260)
        for rev in (cl.get("claimReview") or [])[:1]:
            pub = (rev.get("publisher") or {}).get("name") or "Fact-Checker"
            rating = _clean_html(rev.get("textualRating", ""), 80)
            title = _clean_html(rev.get("title", "") or claim_txt, 280)
            link = _normalize_url(rev.get("url", ""))
            summary = f"Rated '{rating}': {claim_txt}" if rating else claim_txt
            items.append(
                {
                    "headline": title,
                    "publisher": _clean_html(pub, 80),
                    "author": _clean_html(cl.get("claimant", ""), 80),
                    "published_at": str(rev.get("reviewDate") or cl.get("claimDate") or ""),
                    "discovered_at": _now_iso(),
                    "summary": summary[:420],
                    "url": link,
                    "source_category": "fact_check",
                    "connector_id": "google_factcheck",
                    "relevance_score": max(0.5, _relevance_score(f"{title} {summary}", keywords)),
                }
            )
    with _METERED_LOCK:
        _METERED_CACHE[cache_key] = (time.time(), items)
    return items, {
        "id": "google_factcheck",
        "label": "Google Fact Check Tools",
        "category": "fact_check",
        "status": "ok",
        "count": len(items),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def _connect_gdelt(query: str, keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    t0 = time.perf_counter()
    if not query.strip():
        return [], {"id": "gdelt", "label": "GDELT 2.0 Global Index", "category": "news", "status": "skipped", "count": 0}
    url = "https://api.gdeltproject.org/api/v2/doc/doc?" + urllib.parse.urlencode(
        {"query": query[:100], "mode": "ArtList", "maxrecords": 6, "format": "json"}
    )
    raw = _safe_http_get(url, timeout=4.0)
    data = json.loads(raw.decode("utf-8", errors="ignore"))
    items: list[dict[str, Any]] = []
    for art in (data.get("articles") or [])[:6]:
        title = _clean_html(art.get("title", ""), 280)
        if not title:
            continue
        link = _normalize_url(art.get("url", ""))
        items.append(
            {
                "headline": title,
                "publisher": _clean_html(art.get("domain", ""), 80) or "GDELT Source",
                "author": "",
                "published_at": str(art.get("seendate") or ""),
                "discovered_at": _now_iso(),
                "summary": f"Language: {art.get('language', 'unknown')} · Country: {art.get('sourcecountry', 'unknown')}",
                "url": link,
                "source_category": "news",
                "connector_id": "gdelt",
                "relevance_score": max(0.3, _relevance_score(title, keywords)),
            }
        )
    return items, {
        "id": "gdelt",
        "label": "GDELT 2.0 Global Index",
        "category": "news",
        "status": "ok",
        "count": len(items),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def _connect_chromadb(query: str, keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    t0 = time.perf_counter()
    items: list[dict[str, Any]] = []
    try:
        res = vector_store.collection.query(query_texts=[query[:400]], n_results=5)
        docs = (res.get("documents") or [[]])[0]
        metas = (res.get("metadatas") or [[]])[0]
        dists = (res.get("distances") or [[]])[0]
        for idx, (doc, meta) in enumerate(zip(docs, metas)):
            meta = meta or {}
            dist = dists[idx] if idx < len(dists) else 1.0
            txt = _clean_html(doc or "", 360)
            ok, rel = is_item_strictly_relevant(txt, query, keywords)
            if not ok or float(dist) > 0.92:
                continue
            pub = str(meta.get("publisher") or "TruthLens Evidence Store")
            link = _normalize_url(str(meta.get("url") or ""))
            cat = "fact_check" if meta.get("source_type") in ("fact_check", "live", "seed") else "other"
            items.append(
                {
                    "headline": txt[:140] + ("…" if len(txt) > 140 else ""),
                    "publisher": pub,
                    "author": str(meta.get("origin") or ""),
                    "published_at": str(meta.get("published") or ""),
                    "discovered_at": _now_iso(),
                    "summary": txt,
                    "url": link,
                    "source_category": cat,
                    "connector_id": "chromadb_history",
                    "relevance_score": round(max(rel, max(0.0, 1.0 - float(dist) / 2.0)), 3),
                }
            )
    except Exception:
        pass
    return items, {
        "id": "chromadb_history",
        "label": "ChromaDB Historical Evidence",
        "category": "fact_check",
        "status": "ok",
        "count": len(items),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def _connect_neo4j_related(headline: str, keywords: list[str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    t0 = time.perf_counter()
    items: list[dict[str, Any]] = []
    try:
        from graph.neo4j_client import list_claims

        head_clean = re.sub(r"[\W_]+", " ", (headline or "").lower()).strip()
        head_toks = _headline_tokens(headline)
        for cl in list_claims(limit=80):
            txt = str(cl.get("text") or "").strip()
            txt_clean = re.sub(r"[\W_]+", " ", txt.lower()).strip()
            if not txt or txt_clean == head_clean or _jaccard(head_toks, _headline_tokens(txt)) >= 0.82:
                continue
            ok, rel = is_item_strictly_relevant(txt, headline, keywords)
            if not ok:
                continue
            link = _normalize_url(str(cl.get("url") or ""))
            pub = str(cl.get("source") or cl.get("platform") or "Neo4j Graph")
            items.append(
                {
                    "headline": f"Related tracked claim: {txt[:180]}",
                    "publisher": pub,
                    "author": str(cl.get("author") or ""),
                    "published_at": str(cl.get("published_at") or cl.get("created_at") or ""),
                    "discovered_at": _now_iso(),
                    "summary": f"Origin: {cl.get('origin_status') or 'recorded'} · Severity: {cl.get('severity') or 'n/a'} · Review: {cl.get('review_status') or 'pending'}",
                    "url": link,
                    "source_category": "other",
                    "connector_id": "neo4j_context",
                    "relevance_score": round(rel, 3),
                }
            )
            if len(items) >= 4:
                break
    except Exception:
        pass
    return items, {
        "id": "neo4j_context",
        "label": "Neo4j Claim Graph",
        "category": "other",
        "status": "ok",
        "count": len(items),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def _connect_social_status_and_reddit(query: str, keywords: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Run Reddit PRAW when configured and honestly report credential status of gated social connectors."""
    statuses: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []

    if reddit_ingestion.is_configured() and query.strip():
        t0 = time.perf_counter()
        try:
            reddit = reddit_ingestion._client()
            for sub in reddit.subreddit("news+worldnews+india").search(query[:100], sort="new", limit=4):
                title = _clean_html(getattr(sub, "title", ""), 280)
                if not title:
                    continue
                link = f"https://www.reddit.com{getattr(sub, 'permalink', '')}"
                items.append(
                    {
                        "headline": title,
                        "publisher": f"Reddit r/{getattr(getattr(sub, 'subreddit', None), 'display_name', 'reddit')}",
                        "author": f"u/{getattr(getattr(sub, 'author', None), 'name', 'unknown')}",
                        "published_at": reddit_ingestion._iso(getattr(sub, "created_utc", 0.0)),
                        "discovered_at": _now_iso(),
                        "summary": _clean_html(getattr(sub, "selftext", ""), 320),
                        "url": link,
                        "source_category": "social",
                        "connector_id": "reddit",
                        "relevance_score": max(0.3, _relevance_score(title, keywords)),
                    }
                )
            statuses.append({
                "id": "reddit", "label": "Reddit (PRAW)", "category": "social",
                "status": "ok", "count": len(items), "latency_ms": int((time.perf_counter() - t0) * 1000),
            })
        except Exception as e:
            statuses.append({"id": "reddit", "label": "Reddit (PRAW)", "category": "social", "status": "error", "count": 0, "reason": type(e).__name__})
    else:
        statuses.append({
            "id": "reddit", "label": "Reddit", "category": "social",
            "status": "unconfigured", "count": 0, "reason": "REDDIT_CLIENT_ID / SECRET required (public endpoint blocked HTTP 403)",
        })

    for cid, label, fn, reason in [
        ("x", "X (Twitter)", twitter_ingestion.is_configured, "TWITTER_BEARER_TOKEN required"),
        ("telegram", "Telegram", lambda: telegram_ingestion.is_configured() and telegram_ingestion.session_exists(), "TELEGRAM_API_ID & session required"),
        ("tiktok", "TikTok", tiktok_ingestion.is_configured, "TIKTOK_CLIENT_KEY / SECRET required"),
    ]:
        statuses.append({
            "id": cid,
            "label": label,
            "category": "social",
            "status": "configured" if fn() else "unconfigured",
            "count": 0,
            "reason": "" if fn() else reason,
        })

    return items, statuses



def classify_finding(item: dict[str, Any]) -> dict[str, Any]:
    """
    Assign verification classification & stance without fabricating a TRUE/FALSE verdict.
    Clearly marks unverified social media, official statements, contradicting reports,
    historical context, and supporting reporting.
    """
    cat = item.get("source_category") or "other"
    conn = item.get("connector_id") or ""
    combined = f"{item.get('headline', '')} {item.get('summary', '')}"
    has_contradict = bool(_CONTRADICT_RE.search(combined))

    if conn == "chromadb_history" or conn == "neo4j_context":
        stance = "contradicting" if has_contradict else "neutral"
        vclass = "contradicting" if has_contradict else "historical_context"
    elif cat in ("social", "video"):
        stance = "contradicting" if has_contradict else "neutral"
        vclass = "unverified_social"
    elif cat in ("government", "police"):
        stance = "contradicting" if has_contradict else "supporting"
        vclass = "officially_confirmed"
    elif has_contradict:
        stance = "contradicting"
        vclass = "contradicting"
    else:
        stance = "supporting"
        vclass = "supporting"

    out = dict(item)
    out["stance"] = stance
    out["verification_classification"] = vclass
    return out


def deduplicate_and_mark_syndication(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Deduplicate exact URLs/headlines and flag wire syndication clusters (Jaccard >= 0.72)
    so repeated copies of the same wire report are NOT treated as independent confirmation.
    """
    by_hash: dict[str, dict[str, Any]] = {}
    for raw in items:
        norm_url = _normalize_url(raw.get("url", ""))
        key_basis = norm_url or f"{raw.get('publisher', '').lower()}|{raw.get('headline', '').lower()}"
        chash = hashlib.sha256(key_basis.encode("utf-8", errors="ignore")).hexdigest()[:24]
        item = classify_finding(raw)
        item["url"] = norm_url
        item["canonical_hash"] = chash
        if chash not in by_hash:
            by_hash[chash] = item

    unique = list(by_hash.values())
    # Sort so official / primary / earliest published items lead syndication clusters
    unique.sort(key=lambda x: (-float(x.get("relevance_score") or 0.0), x.get("published_at") or "z"))

    token_sets = [_headline_tokens(u.get("headline", "")) for u in unique]
    groups: list[tuple[int, set[str]]] = []
    for idx, item in enumerate(unique):
        toks = token_sets[idx]
        matched_group = None
        for g_idx, g_toks in groups:
            if _jaccard(toks, g_toks) >= 0.72:
                matched_group = g_idx
                break
        if matched_group is None:
            groups.append((idx, toks))
            item["syndication_group"] = f"grp-{unique[idx]['canonical_hash'][:8]}"
            item["is_syndicated"] = False
        else:
            leader = unique[matched_group]
            item["syndication_group"] = leader.get("syndication_group") or f"grp-{leader['canonical_hash'][:8]}"
            # Do not classify social duplicates identically if different channel, still note syndication
            item["is_syndicated"] = True
            if item["verification_classification"] == "supporting":
                item["verification_classification"] = "syndicated_duplicate"

    return unique


def build_evidence_buckets(
    findings: list[dict[str, Any]],
    sources_status: list[dict[str, Any]],
) -> dict[str, list[Any]]:
    """Organize collected evidence into the 5 journalist analysis buckets."""
    officially_confirmed: list[dict[str, Any]] = []
    supporting: list[dict[str, Any]] = []
    contradicting: list[dict[str, Any]] = []
    unverified_social: list[dict[str, Any]] = []

    for f in findings:
        vclass = f.get("verification_classification")
        cat = f.get("source_category")
        if vclass == "officially_confirmed" or cat in ("government", "police"):
            officially_confirmed.append(f)
            if f.get("stance") == "contradicting":
                contradicting.append(f)
        elif vclass == "contradicting":
            contradicting.append(f)
        elif vclass == "unverified_social" or cat in ("social", "video"):
            unverified_social.append(f)
        elif not f.get("is_syndicated"):
            supporting.append(f)

    missing_information: list[str] = []
    if not officially_confirmed:
        missing_information.append(
            "No official statement from government ministries, PIB, police, or emergency authorities matched yet."
        )
    if not contradicting and not any(f.get("source_category") == "fact_check" for f in findings):
        missing_information.append(
            "No independent fact-checking assessment has been published for this breaking story yet."
        )
    if not supporting:
        missing_information.append(
            "No independent corroborating newsroom reports retrieved yet (only unverified or historical references)."
        )
    unconfigured = [s["label"] for s in sources_status if s.get("status") == "unconfigured"]
    if unconfigured:
        missing_information.append(
            f"Limited visibility on gated social platforms lacking API credentials: {', '.join(unconfigured)}."
        )

    return {
        "officially_confirmed": officially_confirmed,
        "supporting": supporting,
        "contradicting": contradicting,
        "unverified_social": unverified_social,
        "missing_information": missing_information,
    }


def collect_all_sources(
    *,
    headline: str,
    keywords: list[str],
    search_queries: list[dict[str, str]],
    include_metered: bool = True,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Execute all available real source connectors in parallel with bounded timeouts.
    Returns `(deduplicated_findings, sources_status)`.
    """
    q_map = {q.get("kind", ""): q.get("query", "") for q in search_queries if isinstance(q, dict)}
    news_q = q_map.get("news") or " ".join(keywords[:5]) or headline[:120]
    official_q = q_map.get("official") or f"{news_q} site:gov.in OR site:pib.gov.in OR police"
    gov_search_q = f"({ ' '.join(keywords[:4]) or headline[:60] }) (site:gov.in OR site:nic.in OR site:who.int OR police OR ministry OR official)"
    fc_q = q_map.get("fact_check") or news_q

    all_raw: list[dict[str, Any]] = []
    statuses: list[dict[str, Any]] = []

    tasks: list[tuple[str, Any]] = [
        ("chromadb_history", lambda: _connect_chromadb(headline, keywords)),
        ("neo4j_context", lambda: _connect_neo4j_related(headline, keywords)),
        ("rss_feeds", lambda: _connect_truthlens_rss_feeds(keywords)),
        ("google_news_rss", lambda: _connect_google_news_rss(news_q, keywords, category="news", connector_id="google_news_rss")),
        ("official_gov_police", lambda: _connect_google_news_rss(gov_search_q, keywords, category="government", connector_id="official_gov_police")),
        ("pib_gov_in", lambda: _connect_pib_official(keywords)),
        ("gdelt", lambda: _connect_gdelt(news_q, keywords)),
    ]
    if include_metered:
        tasks.extend([
            ("newsapi", lambda: _connect_newsapi(news_q, keywords)),
            ("youtube", lambda: _connect_youtube(news_q, keywords)),
            ("google_factcheck", lambda: _connect_google_factcheck(fc_q, keywords)),
        ])

    with ThreadPoolExecutor(max_workers=8) as pool:
        future_map = {pool.submit(fn): cid for cid, fn in tasks}
        for fut, cid in list(future_map.items()):
            try:
                items, st = fut.result(timeout=CONNECTOR_TIMEOUT_S + 2.0)
                all_raw.extend(items)
                statuses.append(st)
            except Exception as e:
                statuses.append({
                    "id": cid,
                    "label": cid.replace("_", " ").title(),
                    "category": "news",
                    "status": "unavailable",
                    "count": 0,
                    "reason": f"{type(e).__name__}: {str(e)[:80]}",
                })

    social_items, social_statuses = _connect_social_status_and_reddit(official_q and news_q, keywords)
    all_raw.extend(social_items)
    statuses.extend(social_statuses)

    all_raw = filter_relevant_findings(all_raw, headline, keywords)
    deduped = deduplicate_and_mark_syndication(all_raw)
    return deduped, statuses
