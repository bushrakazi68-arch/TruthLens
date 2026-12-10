import hashlib
import os
from datetime import datetime
from dotenv import load_dotenv

from text_utils import normalize_text
from language import CORE_LANGUAGES, PULL_ORDER, detect_language

from ingestion.news_ingestion import fetch_news_articles
from ingestion.youtube_ingestion import fetch_youtube_videos
from ingestion.rss_ingestion import fetch_rss_articles
from ingestion.freshness import MAX_POST_AGE_DAYS, is_fresh

# Staged social connectors — scaffolds that return [] until their
# API key is set in backend/.env (see each module + .env.example).
from ingestion import (
    twitter_ingestion,
    telegram_ingestion,
    reddit_ingestion,
    tiktok_ingestion,
)

load_dotenv()


# Registry describing every ingestion source the manager knows about.
# `live` connectors run today; the rest are scaffolds gated on `is_configured()`.
SOURCE_REGISTRY = [
    {"id": "newsapi", "label": "NewsAPI", "kind": "content", "live": True,
     "is_configured": lambda: bool(os.getenv("NEWS_API_KEY"))},
    {"id": "youtube", "label": "YouTube Data API", "kind": "content", "live": True,
     "is_configured": lambda: bool(os.getenv("YOUTUBE_API_KEY"))},
    {"id": "rss", "label": "RSS Feeds", "kind": "content", "live": True,
     "is_configured": lambda: True},
    {"id": "x", "label": "X (Twitter)", "kind": "social", "live": False,
     "is_configured": twitter_ingestion.is_configured},
    {"id": "reddit", "label": "Reddit", "kind": "social", "live": True,
     "is_configured": reddit_ingestion.is_configured},
    {"id": "telegram", "label": "Telegram", "kind": "social", "live": True,
     "is_configured": lambda: telegram_ingestion.is_configured()
                              and telegram_ingestion.session_exists()},
    {"id": "tiktok", "label": "TikTok (Research API)", "kind": "social", "live": True,
     "is_configured": tiktok_ingestion.is_configured},
]


def get_source_status() -> list[dict]:
    """
    Report which sources are wired up and which have their API key set.
    Used by GET /api/sources.
    """
    return [
        {
            "id": s["id"],
            "label": s["label"],
            "kind": s["kind"],
            "live": s["live"],
            "configured": bool(s["is_configured"]()),
        }
        for s in SOURCE_REGISTRY
    ]

# In-memory dedup store (will be replaced by Redis later)
_seen_hashes = set()


def _generate_hash(text: str) -> str:
    """
    Generate a unique hash for a piece of text.
    Used to detect duplicate posts.
    """
    return hashlib.md5(text.strip().lower().encode()).hexdigest()


def _is_duplicate(text: str) -> bool:
    """
    Check if we have already seen this post.
    """
    post_hash = _generate_hash(text)
    if post_hash in _seen_hashes:
        return True
    _seen_hashes.add(post_hash)
    return False


def _clean_text(text: str) -> str:
    """
    Clean a post before it enters the pipeline: collapse whitespace and fold
    typographic punctuation / bad upstream decodes down to plain text, so
    claims don't carry artefacts like "Bangladesh<?>s" into Neo4j.
    """
    if not text:
        return ""
    return normalize_text(text)


# Cheap, no-LLM signals that a post is likely to contain misinformation.
# Used only to RANK posts so the expensive Groq pipeline runs on the most
# suspicious ones first — it is not a verdict.
_SUSPICION_PHRASES = [
    "miracle cure", "they don't want you to know", "they dont want you to know",
    "wake up", "do your own research", "big pharma", "cover-up", "coverup",
    "cover up", "hoax", "exposed", "banned", "censored", "silenced",
    "what they're hiding", "what they are hiding", "mainstream media won't",
    "shocking truth", "the truth about", "you won't believe", "gone wrong",
    "conspiracy", "deep state", "false flag", "plandemic", "microchip",
    "5g", "chemtrail", "flat earth", "vaccine injury", "depopulation",
    "new world order", "globalist", "rigged", "stolen election",
    "crisis actor", "secret", "leaked", "insider says", "bombshell",
]
_SUSPICION_WORDS = [
    "breaking", "urgent", "alert", "warning", "must", "now", "immediately",
    "share", "before", "deleted", "proof", "100%", "guaranteed",
]

# The same ranking cues for Telugu, Hindi and Marathi posts. Without these an
# Indic-script post scores 0.0, loses the top-N cut to any English post, and is
# never analysed - so adding the feeds alone would change nothing visible.
# They are word stems (Indic words inflect), matched as substrings, and like the
# English list they only RANK posts; the detector still makes the call.
_SUSPICION_PHRASES_INDIC = [
    # Telugu
    "వైరల్", "షేర్ చేయండి", "ఫార్వర్డ్", "కుట్ర", "అద్భుత", "హెచ్చరిక",
    "షాకింగ్", "ఫేక్", "వదంతు", "పుకార్", "దాచి", "అసలు నిజం", "అత్యవసర",
    "బ్రేకింగ్", "నిజమేనా",
    # Hindi
    "वायरल", "शेयर करें", "फॉरवर्ड", "चमत्कारी", "साजिश", "अफवाह",
    "छिपा रही", "छुपा रही", "बड़ा खुलासा", "चौंकाने वाला", "फर्जी",
    "सावधान", "सच्चाई", "ब्रेकिंग",
    # Marathi
    "व्हायरल", "शेअर करा", "चमत्कारिक", "कटकारस्थान", "अफवा",
    "खळबळजनक", "धक्कादायक",
    # Bengali
    "ভাইরাল", "শেয়ার করুন", "ফরোয়ার্ড", "অলৌকিক", "ষড়যন্ত্র", "গুজব", "ভুয়া",
    "সাবধান", "চাঞ্চল্যকর", "ফাঁস",
    # Tamil
    "வைரல்", "பகிருங்கள்", "அதிர்ச்சி", "புரளி", "வதந்தி", "போலி", "சதி",
    "எச்சரிக்கை", "அற்புத",
    # Kannada
    "ವೈರಲ್", "ಶೇರ್ ಮಾಡಿ", "ವದಂತಿ", "ಷಡ್ಯಂತ್ರ", "ಎಚ್ಚರಿಕೆ", "ಆಘಾತಕಾರಿ", "ನಕಲಿ", "ಪವಾಡ",
    # Malayalam
    "വൈറൽ", "ഷെയർ ചെയ്യൂ", "വ്യാജ", "കിംവദന്തി", "ഗൂഢാലോചന", "മുന്നറിയിപ്പ്",
    "ഞെട്ടിക്കുന്ന", "അത്ഭുത",
    # Gujarati
    "વાયરલ", "શેર કરો", "અફવા", "ફેક", "ષડયંત્ર", "ચેતવણી", "ચોંકાવનારો", "ચમત્કારિક",
    # Punjabi
    "ਵਾਇਰਲ", "ਸ਼ੇਅਰ ਕਰੋ", "ਅਫਵਾਹ", "ਫਰਜ਼ੀ", "ਸਾਜ਼ਿਸ਼", "ਚੇਤਾਵਨੀ", "ਹੈਰਾਨੀਜਨਕ",
    # Urdu
    "وائرل", "شیئر کریں", "افواہ", "جعلی", "سازش", "انتباہ", "معجزہ", "بریکنگ",
]


def _suspicion_score(text: str) -> float:
    """Heuristic 0..~1 score: higher = more likely to be misinformation."""
    if not text:
        return 0.0

    lowered = text.lower()
    score = 0.0

    for phrase in _SUSPICION_PHRASES:
        if phrase in lowered:
            score += 2.0
    for phrase in _SUSPICION_PHRASES_INDIC:
        if phrase in text:
            score += 2.0
    for word in _SUSPICION_WORDS:
        if word in lowered.split():
            score += 0.6

    # Sensational styling.
    exclamations = text.count("!")
    score += min(exclamations, 4) * 0.4
    if "?!" in text or "!?" in text:
        score += 0.6

    words = [w for w in text.split() if len(w) >= 3]
    if words:
        caps = sum(1 for w in words if w.isupper())
        caps_ratio = caps / len(words)
        if caps_ratio > 0.15:
            score += 1.0 + caps_ratio

    # Normalise to roughly 0..1 (scores above ~8 are already extreme).
    return round(min(score / 8.0, 1.0), 3)


# Slots reserved for each non-English language in a capped batch. Pure ranking
# by suspicion never picks a Telugu or Hindi post: English YouTube/NewsAPI items
# about "conspiracy" or "cancer cure" outscore every regional-language headline,
# so a pull would contain no Telugu at all however many Telugu feeds are wired
# up. Reserved slots take the best-scoring posts of that language; the rest of
# the batch is still filled strictly by score.
#
# Telugu gets the most slots because the detector drops neutral regional news
# (about 1 in 2 reserved posts survive), so a smaller quota would often leave
# no Telugu claim on screen. Override with PULL_LANGUAGE_QUOTA="te=3,hi=2,mr=1";
# set it to "" to switch the reservation off.
_DEFAULT_QUOTA = "te=3,hi=2,mr=1"


def _parse_quota(raw: str) -> dict[str, int]:
    quota: dict[str, int] = {}
    for part in (raw or "").split(","):
        lang, _, n = part.partition("=")
        lang = lang.strip()
        if lang in ("te", "hi", "mr") and n.strip().isdigit():
            quota[lang] = int(n)
    return quota


LANGUAGE_QUOTA = _parse_quota(os.getenv("PULL_LANGUAGE_QUOTA", _DEFAULT_QUOTA))
# Never let reserved slots crowd out more than this share of the batch.
_MAX_RESERVED_SHARE = 0.6
_LANGUAGE_ORDER = ("te", "hi", "mr")


def _language_mix(posts: list[dict]) -> str:
    counts: dict[str, int] = {}
    for p in posts:
        lang = p.get("language", "en")
        counts[lang] = counts.get(lang, 0) + 1
    return ", ".join(f"{k}={v}" for k, v in sorted(counts.items()))


def _select_posts(ranked: list[dict], max_total: int) -> list[dict]:
    """
    `ranked` is sorted by suspicion, best first. Returns `max_total` posts:
    first up to LANGUAGE_QUOTA[lang] of the best posts in each non-English
    language (taken round-robin so one language cannot use every reserved
    slot), then the highest-scoring of what remains. The result is returned
    best-score first.
    """
    reserve_cap = min(int(max_total * _MAX_RESERVED_SHARE), max_total)
    by_lang = {
        lang: [p for p in ranked if p.get("language") == lang]
        for lang in _LANGUAGE_ORDER
    }

    chosen: list[dict] = []
    for round_no in range(max(LANGUAGE_QUOTA.values(), default=0)):
        for lang in _LANGUAGE_ORDER:
            if len(chosen) >= reserve_cap:
                break
            if round_no < LANGUAGE_QUOTA.get(lang, 0) and round_no < len(by_lang[lang]):
                chosen.append(by_lang[lang][round_no])

    taken = {id(p) for p in chosen}
    for p in ranked:
        if len(chosen) >= max_total:
            break
        if id(p) not in taken:
            chosen.append(p)

    chosen.sort(key=_rank_key, reverse=True)
    return chosen


# Posts from fact-checking outlets describe one specific viral claim each, which
# is exactly what the pipeline extracts. Measured on a live run, they produced
# 8 of the 17 stored claims while being a small slice of the candidates; the
# general-news feeds in the same language were mostly dropped as ordinary news.
# So they are tried first. This only affects the ORDER posts are tried in; the
# suspicion score itself (an input to the spread predictor) is left untouched.
_FACT_CHECK_SOURCES = (
    "vishvas", "newsmeter", "newschecker", "factly", "factcrescendo", "boom", "altnews", "alt news",
    "snopes", "politifact", "factcheck", "full fact",
)
FACT_CHECK_RANK_BONUS = 0.3


def _is_fact_checker(source: str) -> bool:
    name = (source or "").lower()
    return any(tag in name for tag in _FACT_CHECK_SOURCES)


def _rank_key(post: dict) -> float:
    return post.get("rank_score", post.get("suspicion_score", 0.0))


def _gather_posts(
    include_news: bool = True,
    include_youtube: bool = True,
    include_rss: bool = True,
    include_twitter: bool = False,
    include_telegram: bool = False,
    include_reddit: bool = False,
    include_tiktok: bool = False,
    max_per_source: int = 20,
    rss_per_feed: int = 5,
    languages=None,
) -> list[dict]:
    """
    Fetch from every enabled source, clean, tag with a language, score, and drop
    duplicates (within this fetch, and anything already analysed earlier).
    Returns EVERY unique post, best suspicion score first. Choosing which of them
    to analyse is the caller's job.

    Nothing is marked as seen here. A post is only remembered once it has really
    been analysed (see mark_seen); otherwise one pull would permanently use up
    the ~150 posts it fetched while analysing only a handful of them.

    The social sources (twitter/telegram/reddit) are off by default and
    only produce posts once their API key is set in backend/.env.

    `languages` limits which RSS feeds are downloaded (default: the four core
    languages). NewsAPI and YouTube only return English, so they are skipped
    when English is not among the languages (saving their API quota too).
    """

    langs = tuple(languages) if languages else CORE_LANGUAGES
    if "en" not in langs:
        include_news = include_youtube = False
    all_posts = []

    # Fetch from NewsAPI
    if include_news:
        try:
            news_posts = fetch_news_articles(max_articles=max_per_source)
            all_posts.extend(news_posts)
            print(f"[ok] NewsAPI: {len(news_posts)} posts fetched")
        except Exception as e:
            print(f"[x] NewsAPI failed: {e}")

    # Fetch from YouTube
    if include_youtube:
        try:
            youtube_posts = fetch_youtube_videos(max_videos=max_per_source)
            all_posts.extend(youtube_posts)
            print(f"[ok] YouTube: {len(youtube_posts)} posts fetched")
        except Exception as e:
            print(f"[x] YouTube failed: {e}")

    # Fetch from RSS feeds
    if include_rss:
        try:
            rss_posts = fetch_rss_articles(max_per_feed=rss_per_feed, languages=langs)
            all_posts.extend(rss_posts)
            print(f"[ok] RSS Feeds: {len(rss_posts)} posts fetched")
        except Exception as e:
            print(f"[x] RSS Feeds failed: {e}")

    # Staged social connectors (return [] unless their API key is set)
    if include_twitter:
        try:
            tw_posts = twitter_ingestion.fetch_twitter_posts(max_posts=max_per_source)
            all_posts.extend(tw_posts)
            print(f"[ok] Twitter/X: {len(tw_posts)} posts fetched")
        except Exception as e:
            print(f"[x] Twitter/X failed: {e}")

    if include_telegram:
        try:
            tg_posts = telegram_ingestion.fetch_telegram_posts(max_posts=max_per_source)
            all_posts.extend(tg_posts)
            print(f"[ok] Telegram: {len(tg_posts)} posts fetched")
        except Exception as e:
            print(f"[x] Telegram failed: {e}")

    if include_reddit:
        try:
            rd_posts = reddit_ingestion.fetch_reddit_posts(max_posts=max_per_source)
            all_posts.extend(rd_posts)
            print(f"[ok] Reddit: {len(rd_posts)} posts fetched")
        except Exception as e:
            print(f"[x] Reddit failed: {e}")

    if include_tiktok:
        try:
            tt_posts = tiktok_ingestion.fetch_tiktok_posts(max_posts=max_per_source)
            all_posts.extend(tt_posts)
            print(f"[ok] TikTok: {len(tt_posts)} posts fetched")
        except Exception as e:
            print(f"[x] TikTok failed: {e}")

    print(f"\nTotal before dedup: {len(all_posts)} posts")

    # Keep the pull "live": drop anything older than the freshness window. Some
    # RSS feeds keep very old entries (one WHO feed reaches back years; a dormant
    # fact-check feed was entirely a year old). Undated posts are kept.
    fresh_posts, stale_by_source = [], {}
    for post in all_posts:
        if is_fresh(post.get("published_at")):
            fresh_posts.append(post)
        else:
            src = post.get("source", "?")
            stale_by_source[src] = stale_by_source.get(src, 0) + 1
    if stale_by_source:
        detail = ", ".join(f"{s}={n}" for s, n in sorted(stale_by_source.items(), key=lambda kv: -kv[1]))
        print(f"[fresh] dropped {sum(stale_by_source.values())} posts older than "
              f"{MAX_POST_AGE_DAYS:g} days ({detail})")
    all_posts = fresh_posts

    # Deduplicate + score
    unique_posts = []
    in_this_fetch = set()
    for post in all_posts:
        text = _clean_text(post.get("text", ""))
        if not text:
            continue
        key = _generate_hash(text)
        if key in _seen_hashes or key in in_this_fetch:
            continue
        in_this_fetch.add(key)
        post["text"] = text
        post["language"] = detect_language(text, post.pop("language_hint", None))
        post["ingested_at"] = datetime.utcnow().isoformat()
        post["suspicion_score"] = _suspicion_score(text)
        post["rank_score"] = post["suspicion_score"] + (
            FACT_CHECK_RANK_BONUS if _is_fact_checker(post.get("source", "")) else 0.0
        )
        unique_posts.append(post)

    print(f"Total after dedup: {len(unique_posts)} unique posts")
    unique_posts.sort(key=_rank_key, reverse=True)
    return unique_posts


def mark_seen(post: dict) -> None:
    """Remember a post that has been analysed so later pulls skip it."""
    _seen_hashes.add(_generate_hash(post.get("text", "")))


def fetch_all_posts(
    include_news: bool = True,
    include_youtube: bool = True,
    include_rss: bool = True,
    include_twitter: bool = False,
    include_telegram: bool = False,
    include_reddit: bool = False,
    include_tiktok: bool = False,
    max_per_source: int = 20,
    max_total: int = 10,
) -> list[dict]:
    """
    Fetch posts from all enabled sources, deduplicate them, then keep only
    the `max_total` posts with the highest heuristic suspicion score so the
    expensive Groq pipeline runs on the most likely-misinformation items.

    Pass max_total=0 to disable the cap and return every unique post.
    """
    print("\n=== Starting ingestion from all sources ===\n")
    unique_posts = _gather_posts(
        include_news=include_news, include_youtube=include_youtube,
        include_rss=include_rss, include_twitter=include_twitter,
        include_telegram=include_telegram, include_reddit=include_reddit,
        include_tiktok=include_tiktok, max_per_source=max_per_source,
    )

    # Keep only the top `max_total`, with a few slots reserved for each
    # non-English language (see _select_posts).
    if max_total and len(unique_posts) > max_total:
        dropped = len(unique_posts) - max_total
        unique_posts = _select_posts(unique_posts, max_total)
        print(
            f"Ranked by suspicion; keeping {max_total} "
            f"(languages: {_language_mix(unique_posts)}), dropping {dropped}"
        )

    for p in unique_posts:
        print(f"  score={p['suspicion_score']:.2f} [{p.get('platform','?')}] {p['text'][:80]}")
        mark_seen(p)

    print("\n=== Ingestion complete ===\n")

    return unique_posts


# Languages a pull can cover, in the order they are worked through. A single pull
# covers only some of them (see main._choose_pull_languages) so its cost stays flat.
PULL_LANGUAGES = PULL_ORDER


def fetch_posts_by_language(
    include_news: bool = True,
    include_youtube: bool = True,
    include_rss: bool = True,
    include_twitter: bool = False,
    include_telegram: bool = False,
    include_reddit: bool = False,
    include_tiktok: bool = False,
    max_per_source: int = 20,
    rss_per_feed: int = 10,
    languages=None,
) -> dict[str, list[dict]]:
    """
    Every unique, not-yet-analysed post, grouped by language and ranked by
    suspicion inside each group. Only the feeds of `languages` are downloaded
    (default: the four core languages). Nothing is capped here: the caller works down
    each list until it has the number of claims it wants, because a share of
    posts is always dropped by the detector as ordinary news.

    Posts are NOT marked as seen here; the caller marks each one it analyses.
    """
    print("\n=== Starting ingestion (per-language) ===\n")
    posts = _gather_posts(
        include_news=include_news, include_youtube=include_youtube,
        include_rss=include_rss, include_twitter=include_twitter,
        include_telegram=include_telegram, include_reddit=include_reddit,
        include_tiktok=include_tiktok, max_per_source=max_per_source,
        rss_per_feed=rss_per_feed, languages=languages,
    )
    wanted = [l for l in PULL_LANGUAGES if l in (tuple(languages) if languages else CORE_LANGUAGES)]
    pools = {lang: [p for p in posts if p.get("language") == lang] for lang in wanted}
    print("Candidates per language: " + ", ".join(f"{k}={len(v)}" for k, v in pools.items()))
    return pools


_KNOWN_PLATFORMS = {"newsapi", "news", "youtube", "rss", "x", "twitter",
                    "telegram", "reddit", "tiktok", "whatsapp"}


def fetch_single_post(text: str, source: str = "manual", *, url: str = "", author: str = "",
                      published_at: str = "") -> dict:
    """
    Package a single manually submitted post for the pipeline.
    Used by the /api/ingest endpoint.

    If `source` names a real platform we label it as such; otherwise the
    post is treated as a manual submission with no verifiable origin.
    """
    cleaned = _clean_text(text)
    platform = source.lower() if source.lower() in _KNOWN_PLATFORMS else "manual"

    return {
        "text": cleaned,
        "source": source,
        "platform": platform,
        "url": url,
        "author": author or ("" if url else "manual_submission"),
        "published_at": published_at,
        "language": detect_language(cleaned),
        "ingested_at": datetime.utcnow().isoformat()
    }