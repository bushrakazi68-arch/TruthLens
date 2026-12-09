"""
Live evidence: find fresh, published material that bears on a specific claim.

The Narrative Drafter used to answer from a corpus indexed once at start-up, so
a claim about this week's story usually had nothing to be checked against. This
module fetches evidence at the moment a claim is analysed, from every source we
hold a key for, stores it in the same vector database (so it shows on the
Evidence page and is reused later), and hands it to the drafter.

Sources
-------
* Fact-check and news RSS feeds in the claim's own language (Hindi, Marathi,
  Telugu, English). No key needed. A claim in Telugu is matched against Telugu
  fact-checkers (Newsmeter, Factly, Vishvas) and Telugu news, plus the English
  fact-checkers.
* NewsAPI (needs NEWS_API_KEY). English only - NewsAPI does not index Hindi,
  Marathi or Telugu - so it is queried with the claim's English wording. It has
  a daily request quota, so it is capped by EVIDENCE_NEWSAPI_DAILY_BUDGET.
* Google Fact Check Tools (optional, needs GOOGLE_FACT_CHECK_API_KEY). Searches
  published fact-checks in all four languages.

Matching an English claim to a Telugu headline cannot use the vector store (its
embedding model is English), so candidates are ranked here by shared keywords,
weighted so words that appear in every headline ("video", "viral", "claim")
count for little and a rare shared word (a name, a place) counts for a lot.

Nothing in here may break the pipeline: every source is isolated, time-boxed and
swallowed on failure. Switch the whole thing off with LIVE_EVIDENCE=0.
"""

import hashlib
import math
import os
import re
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
import json
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from dataclasses import dataclass, field
from datetime import datetime, timezone

from ingestion import rss_ingestion
from ingestion.freshness import cutoff_iso, NEWSAPI_MAX_LOOKBACK_DAYS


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
    return os.getenv("LIVE_EVIDENCE", "1") != "0"


# How many evidence documents are kept per claim.
EVIDENCE_PER_CLAIM = _env_int("EVIDENCE_PER_CLAIM", 3)
# Whole-lookup time box, seconds. The pipeline waits at most this long.
EVIDENCE_TIMEOUT_S = _env_float("EVIDENCE_TIMEOUT_S", 25.0)
# Feeds are cached so one pull of 20 claims reads each publisher once, not 20 times.
FEED_TTL_S = _env_int("EVIDENCE_FEED_TTL_S", 900)
FEED_ENTRIES = _env_int("EVIDENCE_FEED_ENTRIES", 30)
# NewsAPI's free plan is 100 requests/day and the pull itself uses some.
NEWSAPI_DAILY_BUDGET = _env_int("EVIDENCE_NEWSAPI_DAILY_BUDGET", 20)

# This is only the cheap first filter. Words cannot tell the same story from a
# different story about the same people, so the Narrative Drafter makes the
# final call: it is told to ignore any item that is about another claim and
# reports which items it actually relied on.
# A candidate is passed on when it covers at least this share of the
# claim's (rarity-weighted) wording and shares at least MIN_SHARED words
# (2 for very short claims). Fact-checks have a lower bar than news: a debunk of
# the claim is what we are looking for, whereas a news story can share the same
# words without bearing on it.
MIN_SHARED = 3
MIN_COVERAGE_FACT_CHECK = _env_float("EVIDENCE_MIN_COVERAGE_FACT_CHECK", 0.35)
MIN_COVERAGE_NEWS = _env_float("EVIDENCE_MIN_COVERAGE_NEWS", 0.45)
FACT_CHECK_BONUS = 1.5

# Feed names are the keys of rss_ingestion.RSS_FEEDS.
FACT_CHECK_FEEDS = {
    "en": ["Snopes", "PolitiFact", "FactCheck", "Full Fact", "Factly", "WHO"],
    "hi": ["BOOM Hindi", "Vishvas News Hindi", "Alt News Hindi"],
    "te": ["Newsmeter Telugu", "Factly Telugu", "Vishvas News Telugu"],
    "mr": ["Vishvas News Marathi", "FactCrescendo Marathi"],
}
NEWS_FEEDS = {
    "en": ["BBC News", "Times of India", "NDTV", "Al Jazeera", "The Guardian", "NPR"],
    "hi": ["BBC Hindi", "NDTV India", "Amar Ujala", "Dainik Bhaskar", "Aaj Tak"],
    "te": ["BBC Telugu", "Sakshi", "TV9 Telugu", "NTV Telugu", "10TV",
           "Namasthe Telangana", "Oneindia Telugu"],
    "mr": ["BBC Marathi", "TV9 Marathi", "ABP Majha", "Saam TV", "Maharashtra Desha"],
}

KIND_FACT_CHECK = "fact_check"
KIND_NEWS = "news"


# ─── keyword matching ────────────────────────────────────────

# Latin runs, Devanagari (minus the danda), Telugu. `\w` would split Indic words
# at every vowel sign, so the ranges are spelled out.
_WORD = re.compile(r"[A-Za-z0-9]+|[ऀ-ॣ०-ॿ]+|[ఀ-౿]+")

_STOP = frozenset("""
a an the of to in on at by for from with and or but if so as is are was were be been being it its this that these
those he she they we you i his her their our your not no yes do does did done has have had will would can could
should may might must than then there here what which who whom whose when where why how all any some more most
other such only own same too very just also into out up down over under about after before between through
says said say news new today live latest breaking report reports reported according
claim claims claimed video videos viral fake false true post posts shared sharing social media fact check factcheck
""".split())

# The commonest Hindi / Marathi / Telugu function words and generic fact-check
# vocabulary. Anything missed here is still down-weighted by the IDF weighting.
_STOP_INDIC = frozenset("""
लिए साथ यह वह इस उस था थे थी हैं होता होती जाता जाती किया गया गई गए रहा रही रहे कहा सकता कुछ भी तो ही
आणि आहे आहेत होते होता झाले केले केला करून म्हणून तसेच याचा याची यांनी त्यांनी मध्ये
ఈ ఆ ఒక కూడా అని ఉంది ఉన్న ఉన్నారు చేసి చేసిన చేశారు అయిన అయితే మరియు లో కు తో నుంచి
दावा वायरल सच तथ्य फैक्ट चेक वीडियो व्हायरल व्हिडिओ फॅक्ट जाँच जांच
వైరల్ నిజం ఫ్యాక్ట్ చెక్ వీడియో క్లెయిమ్ ఫ్యాక్ట్చెక్
""".split())


def _stem(tok: str) -> str:
    if tok.isascii():
        if len(tok) > 4 and tok.endswith("s") and not tok.endswith("ss"):
            return tok[:-1]
        return tok
    # Telugu and Marathi attach case endings to the noun (కేన్సర్ / కేన్సర్‌కు):
    # comparing the first few characters matches the word whatever its ending.
    return tok[:5]


def keywords(text: str) -> set[str]:
    """Distinct, comparable word stems of `text` (any mix of the four languages)."""
    out = set()
    for tok in _WORD.findall(unicodedata.normalize("NFC", text or "").lower()):
        if tok.isascii():
            if tok in _STOP or len(tok) < 2 or (tok.isdigit() and len(tok) < 4):
                continue
        elif len(tok) < 3 or tok in _STOP_INDIC:
            continue
        out.add(_stem(tok))
    return out


def rank_candidates(claim_kw: set[str], original_kw: set[str], candidates: list[dict]) -> list[dict]:
    """
    Score each candidate by how much of the claim's own wording it covers.

    A Telugu headline is compared with the claim's Telugu original, an English
    one with its English wording, because words only match within a script.
    Each shared word is weighted by rarity (IDF over the candidates, so "video"
    or "fact check" count for little and a name or a place for a lot). The
    result is `coverage`: the share of the claim's rarity-weighted words found
    in the candidate. 1.0 is the same story; a different story that happens to
    share a person's name lands around 0.2-0.3.

    Adds `coverage`, `score` and `shared` to each candidate; best first.
    """
    if not candidates or not (claim_kw or original_kw):
        return []
    token_sets = [keywords(c["text"]) for c in candidates]
    n = len(candidates)
    df: dict[str, int] = {}
    for ts in token_sets:
        for t in ts:
            df[t] = df.get(t, 0) + 1

    def idf(t: str) -> float:
        return math.log(1 + n / max(df.get(t, 0), 1))

    ranked = []
    for cand, ts in zip(candidates, token_sets):
        # English candidates are matched on the claim's English wording;
        # same-language candidates on the original post.
        if cand.get("language") == "en" or not original_kw:
            query = claim_kw | original_kw if cand.get("language") == "en" else claim_kw
        else:
            query = original_kw
        shared = query & ts
        total = sum(idf(t) for t in query)
        got = sum(idf(t) for t in shared)
        ranked.append({
            **cand,
            "coverage": round(got / total, 3) if total else 0.0,
            "score": round(got, 2),
            "shared": sorted(shared),
            "query_size": len(query),
        })
    ranked.sort(key=lambda c: (c["coverage"], c["score"]), reverse=True)
    return ranked


# ─── sources ─────────────────────────────────────────────────

_feed_cache: dict[str, tuple[float, list[dict]]] = {}
_feed_lock = threading.Lock()


def _feed_entries(name: str) -> list[dict]:
    """Recent entries of one named feed, cached for FEED_TTL_S. Never raises."""
    url = rss_ingestion.RSS_FEEDS.get(name)
    if not url:
        return []
    now = time.monotonic()
    with _feed_lock:
        hit = _feed_cache.get(name)
        if hit and now - hit[0] < FEED_TTL_S:
            return hit[1]
    entries = rss_ingestion._fetch_one(name, url, FEED_ENTRIES)
    # An empty answer is usually a transient failure: keep it for a short while
    # only, so a flaky feed is retried by the next claim rather than ignored for 15 min.
    with _feed_lock:
        _feed_cache[name] = (now if entries else now - FEED_TTL_S + 60, entries)
    return entries


def clear_feed_cache() -> None:
    with _feed_lock:
        _feed_cache.clear()


def _feeds_for(language: str) -> list[tuple[str, str]]:
    """(feed name, kind) for the claim's language, fact-checkers first."""
    lang = language if language in FACT_CHECK_FEEDS else "en"
    names = [(n, KIND_FACT_CHECK) for n in FACT_CHECK_FEEDS[lang]]
    if lang != "en":
        names += [(n, KIND_FACT_CHECK) for n in FACT_CHECK_FEEDS["en"]]
    names += [(n, KIND_NEWS) for n in NEWS_FEEDS[lang]]
    if lang != "en":
        names += [(n, KIND_NEWS) for n in NEWS_FEEDS["en"][:3]]
    seen, out = set(), []
    for n, k in names:
        if n not in seen:
            seen.add(n)
            out.append((n, k))
    return out


def rss_candidates(language: str) -> list[dict]:
    """Every cached entry of the feeds relevant to `language`, read in parallel."""
    feeds = _feeds_for(language)
    with ThreadPoolExecutor(max_workers=8) as pool:
        batches = list(pool.map(lambda f: _feed_entries(f[0]), feeds))
    out = []
    for (name, kind), entries in zip(feeds, batches):
        for e in entries:
            out.append({
                "text": e.get("text", ""),
                "publisher": name,
                "url": e.get("url", ""),
                "published": e.get("published_at", ""),
                "kind": kind,
                "origin": "rss",
                "language": e.get("language_hint") or ("en" if name in FACT_CHECK_FEEDS["en"] + NEWS_FEEDS["en"] else language),
            })
    return out


_news_budget = {"day": "", "used": 0, "blocked": False}
_news_lock = threading.Lock()


def _news_take_budget() -> bool:
    """Reserve one NewsAPI request for today. False once the budget is spent or NewsAPI said stop."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with _news_lock:
        if _news_budget["day"] != today:
            _news_budget.update(day=today, used=0, blocked=False)
        if _news_budget["blocked"] or _news_budget["used"] >= NEWSAPI_DAILY_BUDGET:
            return False
        _news_budget["used"] += 1
        return True


def newsapi_status() -> dict:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with _news_lock:
        used = _news_budget["used"] if _news_budget["day"] == today else 0
        blocked = _news_budget["blocked"] and _news_budget["day"] == today
    return {
        "configured": bool(os.getenv("NEWS_API_KEY")),
        "used_today": used,
        "daily_budget": NEWSAPI_DAILY_BUDGET,
        "blocked": blocked,
    }


_GENERIC_QUERY_WORDS = frozenset("claim claims video viral fake false true shared post says said".split())


def newsapi_query(claim: str, max_terms: int = 4) -> str:
    """The most distinctive English words of the claim, as a NewsAPI query."""
    words, seen = [], set()
    for tok in re.findall(r"[A-Za-z0-9]+", claim or ""):
        low = tok.lower()
        if low in _STOP or low in _GENERIC_QUERY_WORDS or low in seen or len(low) < 3:
            continue
        seen.add(low)
        words.append(tok)
    # Longer words are rarer and more specific; keep reading order for readability.
    keep = set(sorted(words, key=len, reverse=True)[:max_terms])
    return " ".join(w for w in words if w in keep)


def newsapi_candidates(claim: str) -> list[dict]:
    """English articles about the claim. [] when unconfigured, over budget or failing."""
    if not os.getenv("NEWS_API_KEY"):
        return []
    query = newsapi_query(claim)
    if not query or not _news_take_budget():
        return []
    try:
        from ingestion.news_ingestion import news_client
        extra = {}
        after = cutoff_iso(NEWSAPI_MAX_LOOKBACK_DAYS)
        if after:
            extra["from_param"] = after.rstrip("Z")
        resp = news_client.get_everything(
            q=query, language="en", sort_by="relevancy", page_size=8, **extra
        )
    except Exception as e:
        msg = str(e).lower()
        if "ratelimit" in msg or "rate limit" in msg or "maximum" in msg or "too many" in msg:
            with _news_lock:
                _news_budget["blocked"] = True
        print(f"[evidence] NewsAPI: {e}")
        return []

    out = []
    for art in resp.get("articles", []) or []:
        title = (art.get("title") or "").strip()
        if not title or title == "[Removed]":
            continue
        desc = rss_ingestion._plain(art.get("description") or "")
        text = f"{title}. {desc[:300]}" if desc and not desc.startswith(title) else title
        out.append({
            "text": rss_ingestion._plain(text),
            "publisher": ((art.get("source") or {}).get("name")) or "NewsAPI",
            "url": art.get("url") or "",
            "published": art.get("publishedAt") or "",
            "kind": KIND_NEWS,
            "origin": "newsapi",
            "language": "en",
        })
    return out


def factcheck_api_configured() -> bool:
    return bool(os.getenv("GOOGLE_FACT_CHECK_API_KEY"))


def parse_factcheck_response(payload: dict, language: str) -> list[dict]:
    """Google Fact Check Tools `claims:search` response -> candidates."""
    out = []
    for c in (payload or {}).get("claims", []) or []:
        for review in c.get("claimReview", []) or []:
            publisher = (review.get("publisher") or {}).get("name") or "Fact checker"
            title = (review.get("title") or "").strip()
            rating = (review.get("textualRating") or "").strip()
            reviewed = (c.get("text") or "").strip()
            parts = [title or reviewed]
            if reviewed and title and reviewed not in title:
                parts.append(f"Claim reviewed: {reviewed}")
            if rating:
                parts.append(f"Rating: {rating}")
            out.append({
                "text": ". ".join(p for p in parts if p),
                "publisher": publisher,
                "url": review.get("url") or "",
                "published": review.get("reviewDate") or "",
                "kind": KIND_FACT_CHECK,
                "origin": "factcheck_api",
                "language": review.get("languageCode") or language,
            })
    return out


def factcheck_api_candidates(claim: str, original: str, language: str) -> list[dict]:
    """Published fact-checks for the claim, searched in English and in its own language."""
    key = os.getenv("GOOGLE_FACT_CHECK_API_KEY")
    if not key:
        return []
    searches = [(claim, "en")]
    if language != "en" and original.strip():
        searches.append((original.strip()[:200], language))
    out = []
    for query, lang in searches:
        url = "https://factchecktools.googleapis.com/v1alpha1/claims:search?" + urllib.parse.urlencode(
            {"query": query[:200], "languageCode": lang, "pageSize": 5, "maxAgeDays": 90, "key": key}
        )
        try:
            with urllib.request.urlopen(url, timeout=12) as resp:
                out += parse_factcheck_response(json.load(resp), lang)
        except Exception as e:
            print(f"[evidence] Fact Check API ({lang}): {e}")
    return out


# ─── gathering ───────────────────────────────────────────────

@dataclass
class LiveEvidence:
    docs: list = field(default_factory=list)    # best first
    counts: dict = field(default_factory=dict)  # origin -> documents kept
    errors: list = field(default_factory=list)
    elapsed_s: float = 0.0


def doc_id(candidate: dict) -> str:
    basis = (candidate.get("url") or candidate["text"]).strip().lower()
    return "live-" + hashlib.md5(basis.encode()).hexdigest()[:12]


def _dedupe(ranked: list[dict]) -> list[dict]:
    seen, out = set(), []
    for c in ranked:
        key = doc_id(c)
        if key in seen:
            continue
        seen.add(key)
        out.append(c)
    return out


def _passes(c: dict) -> bool:
    floor = MIN_COVERAGE_FACT_CHECK if c["kind"] == KIND_FACT_CHECK else MIN_COVERAGE_NEWS
    needed = 2 if c.get("query_size", 0) <= 4 else MIN_SHARED
    return len(c["shared"]) >= needed and c["coverage"] >= floor


def select_evidence(claim: str, original: str, candidates: list[dict],
                    exclude_urls: set[str] | None = None, limit: int = EVIDENCE_PER_CLAIM) -> list[dict]:
    """Pick the candidates that genuinely bear on the claim, best first."""
    exclude = {u for u in (exclude_urls or set()) if u}
    pool = [c for c in candidates if c.get("url") not in exclude]
    ranked = rank_candidates(keywords(claim), keywords(original), pool)
    good = [c for c in ranked if _passes(c)]
    good.sort(key=lambda c: c["coverage"] * (FACT_CHECK_BONUS if c["kind"] == KIND_FACT_CHECK else 1.0),
              reverse=True)
    return _dedupe(good)[:limit]


def store_live_evidence(docs: list[dict], domain: str = "") -> list[str]:
    """
    Index evidence documents in the vector database (idempotent). Returns the
    errors, never raises. Only the evidence the counter-narrative actually
    relied on is stored: candidates the model rejected as being about some other
    claim would otherwise pile up as noise, pull after pull.
    """
    errors: list[str] = []
    if not docs:
        return errors
    from storage.vector_store import add_document, SOURCE_LIVE
    for c in docs:
        try:
            add_document(
                c["id"], c["text"], publisher=c["publisher"], domain=domain,
                source_type=SOURCE_LIVE, url=c["url"], language=c["language"],
                published=c["published"], fetched_at=c["fetched_at"], origin=c["origin"],
            )
        except Exception as e:
            errors.append(f"store {c.get('id')}: {e}")
    return errors


def gather_live_evidence(claim: str, original: str = "", language: str = "en", *,
                         exclude_urls: set[str] | None = None) -> LiveEvidence:
    """
    Fetch and rank live evidence for one claim. Nothing is stored here: the
    caller stores what the counter-narrative used (see `store_live_evidence`).
    Never raises; on any failure returns what it has, possibly nothing.
    """
    started = time.perf_counter()
    result = LiveEvidence()
    if not enabled() or not (claim or "").strip():
        return result

    claim, original = claim.strip(), (original or "").strip()
    language = language if language in FACT_CHECK_FEEDS else "en"

    # Feeds and Google Fact Check cost nothing, so they always run, in parallel.
    # NewsAPI has a small daily quota (and the pull itself spends some of it), so
    # it is only asked when those did not already find enough evidence.
    deadline = started + EVIDENCE_TIMEOUT_S
    candidates: list[dict] = []

    def run(jobs: dict) -> None:
        # Not a `with` block: leaving it would wait for a stuck source.
        pool = ThreadPoolExecutor(max_workers=len(jobs))
        futures = {name: pool.submit(fn) for name, fn in jobs.items()}
        for name, fut in futures.items():
            try:
                candidates.extend(fut.result(timeout=max(0.1, deadline - time.perf_counter())))
            except FutureTimeout:
                result.errors.append(f"{name}: timed out")
            except Exception as e:
                result.errors.append(f"{name}: {e}")
        pool.shutdown(wait=False)

    run({
        "rss": lambda: rss_candidates(language),
        "factcheck_api": lambda: factcheck_api_candidates(claim, original, language),
    })
    chosen = select_evidence(claim, original, candidates, exclude_urls)
    if len(chosen) < EVIDENCE_PER_CLAIM:
        run({"newsapi": lambda: newsapi_candidates(claim)})
        chosen = select_evidence(claim, original, candidates, exclude_urls)

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for c in chosen:
        c["id"] = doc_id(c)
        c["text"] = f"{c['publisher']}: {c['text']}"
        c["fetched_at"] = stamp
        result.counts[c["origin"]] = result.counts.get(c["origin"], 0) + 1

    result.docs = chosen
    result.elapsed_s = round(time.perf_counter() - started, 2)
    return result


def status() -> dict:
    """What live evidence can currently draw on (shown on the Evidence page)."""
    return {
        "enabled": enabled(),
        "rss_feeds": {lang: len(FACT_CHECK_FEEDS[lang]) + len(NEWS_FEEDS[lang]) for lang in FACT_CHECK_FEEDS},
        "newsapi": newsapi_status(),
        "factcheck_api": {"configured": factcheck_api_configured()},
    }
