"""
Read-only analytics & methodology adapter for the TruthLens Voice Assistant.

Single source of truth:
  - Claims, reviews, origin chains, spread outputs, and audit trails come
    directly from Neo4j via `graph.neo4j_client.list_claims()` and
    `verify_claim_chain()`.
  - RAG evidence counts and sources come from Chroma via
    `storage.vector_store` and `ingestion.evidence_fetcher.status()`.
  - Ingestion source health and LLM provider status come from
    `ingestion.ingestion_manager.get_source_status()` and `llm.llm_status()`.

Nothing here invents statistics, modifies calculation rules, or substitutes
missing local/regional data with national/global averages.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from agents.claim_detector import REVIEW_SEVERITY_THRESHOLD
from agents.spread_predictor import GRAPH_BACKEND
from graph.neo4j_client import claim_usage_by_evidence, list_claims, verify_claim_chain
from ingestion import evidence_fetcher
from ingestion.freshness import parse_published
from ingestion.ingestion_manager import get_source_status
import llm as groq_llm
from storage.vector_store import count_documents, list_documents


# ---------------------------------------------------------------------------
# Geographic taxonomy & outlet-region mapping (honest, explicit coverage)
# ---------------------------------------------------------------------------

_INDIA_OUTLETS = {
    "times of india", "ndtv", "ndtv india", "amar ujala", "dainik bhaskar",
    "aaj tak", "boom hindi", "vishvas news hindi", "alt news hindi", "alt news",
    "sakshi", "tv9 telugu", "ntv telugu", "10tv", "namasthe telangana",
    "oneindia telugu", "newsmeter telugu", "factly telugu", "vishvas news telugu",
    "tv9 marathi", "abp majha", "saam tv", "maharashtra desha",
    "vishvas news marathi", "factcrescendo marathi", "factly",
    "bbc hindi", "bbc telugu", "bbc marathi", "pti", "ani", "pib",
}

_STATE_PROXY_LANG = {
    "maharashtra": {"mr"},
    "telangana": {"te"},
    "andhra pradesh": {"te"},
}

_REGION_DEFS: dict[str, dict[str, Any]] = {
    "global": {
        "canonical": "Global",
        "level": "global",
        "keywords": [],
        "outlets": set(),
        "languages": set(),
    },
    "india": {
        "canonical": "India",
        "level": "national",
        "keywords": [
            "india", "indian", "bharat", "भारत", "हिंदुस्तान", "new delhi", "delhi",
            "mumbai", "maharashtra", "karnataka", "bengaluru", "bangalore", "telangana",
            "hyderabad", "andhra pradesh", "gujarat", "ahmedabad", "tamil nadu", "chennai",
            "kerala", "kolkata", "west bengal", "uttar pradesh", "lucknow", "rajasthan",
            "jaipur", "punjab", "bihar", "patna", "odisha", "assam", "rbi", "sebi",
            "lok sabha", "election commission", "aadhaar", "upi", "isro", "aiims",
        ],
        "outlets": _INDIA_OUTLETS,
        "languages": {"hi", "mr", "te"},
    },
    "maharashtra": {
        "canonical": "Maharashtra",
        "level": "state",
        "keywords": [
            "maharashtra", "महाराष्ट्र", "mumbai", "मुंबई", "bombay", "pune", "पुणे",
            "nagpur", "नागपूर", "thane", "nashik", "aurangabad", "chhatrapati sambhajinagar",
            "kolhapur", "solapur", "bmc", "mantralaya",
        ],
        "outlets": {
            "tv9 marathi", "abp majha", "saam tv", "maharashtra desha",
            "vishvas news marathi", "factcrescendo marathi", "bbc marathi",
        },
        "languages": {"mr"},
    },
    "mumbai": {
        "canonical": "Mumbai",
        "level": "city",
        "keywords": ["mumbai", "मुंबई", "bombay", "bmc", "navi mumbai", "thane"],
        "outlets": set(),
        "languages": set(),
    },
    "pune": {
        "canonical": "Pune",
        "level": "city",
        "keywords": ["pune", "पुणे", "pimpri", "chinchwad"],
        "outlets": set(),
        "languages": set(),
    },
    "karnataka": {
        "canonical": "Karnataka",
        "level": "state",
        "keywords": [
            "karnataka", "ಕರ್ನಾಟಕ", "कर्नाटक", "bengaluru", "bangalore", "mysuru",
            "mysore", "mangaluru", "mangalore", "hubballi", "hubli", "belagavi",
        ],
        "outlets": set(),
        "languages": set(),
    },
    "bengaluru": {
        "canonical": "Bengaluru",
        "level": "city",
        "keywords": ["bengaluru", "bangalore", "बेंगलुरु"],
        "outlets": set(),
        "languages": set(),
    },
    "telangana": {
        "canonical": "Telangana",
        "level": "state",
        "keywords": [
            "telangana", "తెలంగాణ", "तेलंगाना", "hyderabad", "హైదరాబాద్", "secunderabad",
            "warangal", "nizamabad", "karimnagar",
        ],
        "outlets": {"namasthe telangana", "newsmeter telugu"},
        "languages": {"te"},
    },
    "hyderabad": {
        "canonical": "Hyderabad",
        "level": "city",
        "keywords": ["hyderabad", "హైదరాబాద్", "हैदराबाद", "secunderabad"],
        "outlets": set(),
        "languages": set(),
    },
    "andhra pradesh": {
        "canonical": "Andhra Pradesh",
        "level": "state",
        "keywords": [
            "andhra pradesh", "andhra", "ఆంధ్రప్రదేశ్", "amaravati", "vijayawada",
            "visakhapatnam", "vizag", "tirupati", "guntur",
        ],
        "outlets": {"sakshi", "tv9 telugu", "ntv telugu", "10tv", "oneindia telugu", "factly telugu"},
        "languages": {"te"},
    },
    "gujarat": {
        "canonical": "Gujarat",
        "level": "state",
        "keywords": ["gujarat", "गुजरात", "ગુજરાત", "ahmedabad", "surat", "vadodara", "rajkot", "gandhinagar"],
        "outlets": set(),
        "languages": set(),
    },
    "tamil nadu": {
        "canonical": "Tamil Nadu",
        "level": "state",
        "keywords": ["tamil nadu", "तमिलनाडु", "தமிழ்நாடு", "chennai", "madras", "coimbatore", "madurai"],
        "outlets": set(),
        "languages": set(),
    },
    "delhi": {
        "canonical": "Delhi / NCR",
        "level": "city_state",
        "keywords": ["delhi", "new delhi", "दिल्ली", "नई दिल्ली", "ncr", "noida", "gurugram", "gurgaon"],
        "outlets": set(),
        "languages": set(),
    },
    "uttar pradesh": {
        "canonical": "Uttar Pradesh",
        "level": "state",
        "keywords": ["uttar pradesh", "उत्तर प्रदेश", "lucknow", "varanasi", "kanpur", "prayagraj", "agra", "ayodhya"],
        "outlets": set(),
        "languages": set(),
    },
    "west bengal": {
        "canonical": "West Bengal",
        "level": "state",
        "keywords": ["west bengal", "पश्चिम बंगाल", "kolkata", "calcutta", "howrah", "siliguri"],
        "outlets": set(),
        "languages": set(),
    },
    "kerala": {
        "canonical": "Kerala",
        "level": "state",
        "keywords": ["kerala", "केरल", "kochi", "cochin", "thiruvananthapuram", "kozhikode"],
        "outlets": set(),
        "languages": set(),
    },
    "punjab": {
        "canonical": "Punjab",
        "level": "state",
        "keywords": ["punjab", "पंजाब", "chandigarh", "amritsar", "ludhiana", "jalandhar"],
        "outlets": set(),
        "languages": set(),
    },
    "bihar": {
        "canonical": "Bihar",
        "level": "state",
        "keywords": ["bihar", "बिहार", "patna", "gaya", "muzaffarpur"],
        "outlets": set(),
        "languages": set(),
    },
    "rajasthan": {
        "canonical": "Rajasthan",
        "level": "state",
        "keywords": ["rajasthan", "राजस्थान", "jaipur", "jodhpur", "udaipur", "kota"],
        "outlets": set(),
        "languages": set(),
    },
    "odisha": {
        "canonical": "Odisha",
        "level": "state",
        "keywords": ["odisha", "orissa", "ओडिशा", "bhubaneswar", "cuttack", "puri"],
        "outlets": set(),
        "languages": set(),
    },
    "assam": {
        "canonical": "Assam",
        "level": "state",
        "keywords": ["assam", "असम", "guwahati", "dispur", "dibrugarh"],
        "outlets": set(),
        "languages": set(),
    },
    "united states": {
        "canonical": "United States",
        "level": "country",
        "keywords": ["united states", "u.s.", "usa", "america", "american", "washington", "congress", "cdc", "fda", "fbi", "white house", "new york", "california", "texas"],
        "outlets": {"npr", "snopes", "politifact", "factcheck"},
        "languages": set(),
    },
    "united kingdom": {
        "canonical": "United Kingdom",
        "level": "country",
        "keywords": ["united kingdom", "u.k.", "britain", "british", "london", "nhs", "westminster"],
        "outlets": {"bbc news", "the guardian", "full fact"},
        "languages": set(),
    },
}

_REGION_ALIASES = {
    "world": "global",
    "worldwide": "global",
    "international": "global",
    "all": "global",
    "bharat": "india",
    "national": "india",
    "indian": "india",
    "bombay": "mumbai",
    "bangalore": "bengaluru",
    "new delhi": "delhi",
    "ncr": "delhi",
    "calcutta": "west bengal",
    "kolkata": "west bengal",
    "chennai": "tamil nadu",
    "madras": "tamil nadu",
    "ahmedabad": "gujarat",
    "orissa": "odisha",
    "us": "united states",
    "usa": "united states",
    "america": "united states",
    "uk": "united kingdom",
    "britain": "united kingdom",
    "england": "united kingdom",
}


# ---------------------------------------------------------------------------
# Short-lived read-only cache (10s TTL) so follow-up voice turns answer fast
# without hammering Neo4j Aura on every turn; invalidated after new investigations.
# ---------------------------------------------------------------------------

_CACHE_TTL_S = float(os.getenv("VOICE_ANALYTICS_CACHE_TTL_S", "10.0"))
_cache_lock = threading.Lock()
_claims_cache: dict[str, Any] = {"ts": 0.0, "limit": 0, "claims": None}
_docs_count_cache: dict[str, Any] = {"ts": 0.0, "count": None}


def invalidate_analytics_cache() -> None:
    """Clear short-lived snapshot cache after a new claim is investigated."""
    with _cache_lock:
        _claims_cache["ts"] = 0.0
        _claims_cache["claims"] = None
        _docs_count_cache["ts"] = 0.0
        _docs_count_cache["count"] = None


def _get_claims_cached(limit: int = 300) -> list[dict]:
    now = time.monotonic()
    with _cache_lock:
        if (
            _claims_cache["claims"] is not None
            and _claims_cache["limit"] >= limit
            and (now - _claims_cache["ts"]) < _CACHE_TTL_S
        ):
            return _claims_cache["claims"][:limit]
    claims = list_claims(limit=limit)
    with _cache_lock:
        _claims_cache["ts"] = time.monotonic()
        _claims_cache["limit"] = limit
        _claims_cache["claims"] = claims
    return claims


def _get_doc_count_cached() -> int:
    now = time.monotonic()
    with _cache_lock:
        if _docs_count_cache["count"] is not None and (now - _docs_count_cache["ts"]) < _CACHE_TTL_S:
            return int(_docs_count_cache["count"])
    cnt = count_documents()
    with _cache_lock:
        _docs_count_cache["ts"] = time.monotonic()
        _docs_count_cache["count"] = cnt
    return cnt


# ---------------------------------------------------------------------------
# Helpers matching existing TruthLens semantics
# ---------------------------------------------------------------------------

def severity_band(sev: Any) -> str:
    val = int(sev) if isinstance(sev, (int, float)) else 5
    if val >= 8:
        return "critical"
    if val >= 6:
        return "high"
    if val >= 4:
        return "medium"
    return "low"


def _safe_json_list(raw: Any) -> list:
    if isinstance(raw, list):
        return raw
    if not isinstance(raw, str) or not raw.strip():
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except ValueError:
        return []


def _parse_claim_timestamp(c: dict) -> datetime | None:
    for field in ("updated_at", "created_at", "published_at"):
        dt = parse_published(c.get(field))
        if dt is not None:
            return dt
    trail = c.get("audit_trail") or []
    if trail:
        dt = parse_published(trail[-1].get("timestamp"))
        if dt is not None:
            return dt
    return None


def _pipeline_latency_seconds(c: dict) -> float | None:
    trail = c.get("audit_trail") or []
    if len(trail) < 2:
        return None
    start = parse_published(trail[0].get("timestamp"))
    end = parse_published(trail[-1].get("timestamp"))
    if start is None or end is None or end < start:
        return None
    return (end - start).total_seconds()


def _parse_period(time_period: str | None) -> tuple[str, timedelta | None, timedelta | None]:
    """Return (normalized_label, lookback_delta, offset_end_delta)."""
    raw = (time_period or "all").strip().lower()
    mapping = {
        "24h": ("24h", timedelta(hours=24), timedelta(0)),
        "1d": ("24h", timedelta(hours=24), timedelta(0)),
        "today": ("24h", timedelta(hours=24), timedelta(0)),
        "7d": ("7d", timedelta(days=7), timedelta(0)),
        "week": ("7d", timedelta(days=7), timedelta(0)),
        "30d": ("30d", timedelta(days=30), timedelta(0)),
        "month": ("30d", timedelta(days=30), timedelta(0)),
        "previous_24h": ("previous_24h", timedelta(hours=48), timedelta(hours=24)),
        "previous_7d": ("previous_7d", timedelta(days=14), timedelta(days=7)),
        "previous_30d": ("previous_30d", timedelta(days=60), timedelta(days=30)),
        "all": ("all", None, None),
    }
    if raw in mapping:
        return mapping[raw]
    m = re.match(r"^(\d+)\s*d(?:ays?)?$", raw)
    if m:
        days = max(1, min(365, int(m.group(1))))
        return (f"{days}d", timedelta(days=days), timedelta(0))
    m_h = re.match(r"^(\d+)\s*h(?:ours?)?$", raw)
    if m_h:
        hrs = max(1, min(720, int(m_h.group(1))))
        return (f"{hrs}h", timedelta(hours=hrs), timedelta(0))
    return ("all", None, None)


def _filter_by_time(
    claims: list[dict],
    time_period: str | None,
    now: datetime | None = None,
) -> tuple[list[dict], dict[str, Any]]:
    now = now or datetime.now(timezone.utc)
    label, lookback, end_offset = _parse_period(time_period)
    if lookback is None:
        dated = [dt for c in claims if (dt := _parse_claim_timestamp(c)) is not None]
        return list(claims), {
            "time_period": "all",
            "window_start": min(dated).isoformat() if dated else None,
            "window_end": now.isoformat(),
            "undated_records_excluded": 0,
            "total_dated_records": len(dated),
        }

    window_end = now - (end_offset or timedelta(0))
    window_start = now - lookback
    kept = []
    undated = 0
    for c in claims:
        dt = _parse_claim_timestamp(c)
        if dt is None:
            undated += 1
            continue
        if window_start <= dt <= window_end:
            kept.append(c)

    return kept, {
        "time_period": label,
        "window_start": window_start.isoformat(),
        "window_end": window_end.isoformat(),
        "undated_records_excluded": undated,
    }


def _normalize_region(region: str | None) -> str:
    key = (region or "global").strip().lower()
    return _REGION_ALIASES.get(key, key if key in _REGION_DEFS else key)


def _claim_outlets(c: dict) -> set[str]:
    outlets = set()
    for val in (c.get("post_source"), c.get("source")):
        if isinstance(val, str) and val.strip():
            outlets.add(val.strip().lower())
    for item in _safe_json_list(c.get("origin_timeline")):
        if isinstance(item, dict):
            outlet = str(item.get("outlet") or "").strip().lower()
            if outlet:
                outlets.add(outlet)
    return outlets


def _keyword_in_text(kw: str, lowered_text: str) -> bool:
    if len(kw) <= 3 and kw.isascii():
        return bool(re.search(rf"\b{re.escape(kw)}\b", lowered_text))
    return kw in lowered_text


def _match_region(c: dict, region_key: str) -> str | None:
    """Return match basis ('global', 'explicit_mention', 'outlet_or_language_proxy') or None."""
    if region_key == "global":
        return "global"

    spec = _REGION_DEFS.get(region_key)
    combined = " ".join(
        str(c.get(k) or "")
        for k in ("claim", "original_text", "detection_rationale", "origin_summary", "post_source", "source")
    ).lower()

    if spec:
        for kw in spec["keywords"]:
            if _keyword_in_text(kw, combined):
                return "explicit_mention"
        outlets = _claim_outlets(c)
        if any(any(o in cand for o in spec["outlets"]) for cand in outlets):
            return "outlet_or_language_proxy"
        if (c.get("language") or "").lower() in spec["languages"]:
            return "outlet_or_language_proxy"
        return None

    # Fallback: arbitrary city/country query matched strictly against stored text
    if region_key and _keyword_in_text(region_key, combined):
        return "explicit_mention"
    return None


def _freshness_summary(claims: list[dict], now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    stamps = sorted(dt for c in claims if (dt := _parse_claim_timestamp(c)) is not None)
    newest = stamps[-1] if stamps else None
    oldest = stamps[0] if stamps else None
    age_hours = round((now - newest).total_seconds() / 3600.0, 2) if newest else None
    return {
        "queried_at": now.isoformat(),
        "newest_record_at": newest.isoformat() if newest else None,
        "oldest_record_at": oldest.isoformat() if oldest else None,
        "newest_age_hours": age_hours,
        "is_stale": bool(age_hours is not None and age_hours > 168.0),  # > 7 days
    }


def _claim_brief(c: dict) -> dict[str, Any]:
    sev_num = int(c.get("severity") or 5)
    ts = _parse_claim_timestamp(c)
    return {
        "id": c.get("id") or "",
        "claim": c.get("claim") or c.get("original_text") or "",
        "original_text": c.get("original_text") or "",
        "category": c.get("category") or "other",
        "language": c.get("language") or "en",
        "platform": c.get("platform") or "manual",
        "post_source": c.get("post_source") or c.get("source") or "",
        "severity_score": sev_num,
        "severity_band": severity_band(sev_num),
        "detection_confidence": c.get("detection_confidence"),
        "is_misinformation": bool(c.get("is_misinformation")),
        "detection_status": c.get("detection_status") or "",
        "review_status": c.get("review_status") or "pending",
        "origin_source": c.get("source") or "",
        "origin_outlet_count": c.get("origin_outlet_count") or 0,
        "risk_score": c.get("risk_score"),
        "spread_r0": c.get("spread_r0"),
        "predicted_reach": c.get("predicted_reach"),
        "spread_current_reach": c.get("spread_current_reach"),
        "narrative_status": c.get("narrative_status") or "",
        "timestamp": ts.isoformat() if ts else None,
    }


def _summarize_claims(claims: list[dict], evidence_count: int) -> dict[str, Any]:
    total = len(claims)
    sev_counts = Counter(severity_band(c.get("severity")) for c in claims)
    high_critical = sev_counts["high"] + sev_counts["critical"]
    approved = sum(1 for c in claims if c.get("review_status") == "approved")
    rejected = sum(1 for c in claims if c.get("review_status") == "rejected")
    pending = sum(1 for c in claims if not c.get("review_status"))
    gated_queue = sum(
        1 for c in claims
        if c.get("detection_status") == "review_required" and not c.get("review_status")
    )
    reviewed = approved + rejected
    latencies = [lat for c in claims if (lat := _pipeline_latency_seconds(c)) is not None]
    risks = [float(c["risk_score"]) for c in claims if isinstance(c.get("risk_score"), (int, float))]
    confs = [float(c["detection_confidence"]) for c in claims if isinstance(c.get("detection_confidence"), (int, float))]

    by_domain = dict(Counter(c.get("category") or "other" for c in claims).most_common())
    by_language = dict(Counter((c.get("language") or "en").lower() for c in claims).most_common())
    by_platform = dict(Counter((c.get("platform") or "manual").lower() for c in claims).most_common())

    return {
        "total_claims": total,
        "flagged_high_critical": high_critical,
        "severity_distribution": {
            "critical": sev_counts["critical"],
            "high": sev_counts["high"],
            "medium": sev_counts["medium"],
            "low": sev_counts["low"],
        },
        "under_review": pending,
        "gated_review_queue_length": gated_queue,
        "corrections_published": approved,
        "rejected_count": rejected,
        "containment_success_rate_pct": round((approved / reviewed) * 100.0, 1) if reviewed > 0 else None,
        "reviewed_denominator": reviewed,
        "indexed_fact_check_count": evidence_count,
        "avg_pipeline_latency_s": round(sum(latencies) / len(latencies), 1) if latencies else None,
        "avg_risk_score": round(sum(risks) / len(risks), 3) if risks else None,
        "avg_detection_confidence": round(sum(confs) / len(confs), 3) if confs else None,
        "by_domain": by_domain,
        "by_language": by_language,
        "by_platform": by_platform,
    }


# ---------------------------------------------------------------------------
# Public Read-Only Analytics Operations
# ---------------------------------------------------------------------------

def get_current_analytics(
    *,
    time_period: str = "all",
    scope: str = "global",
    domain: str = "",
    language: str = "",
    limit: int = 300,
) -> dict[str, Any]:
    all_claims = _get_claims_cached(limit=limit)
    evidence_count = _get_doc_count_cached()
    now = datetime.now(timezone.utc)

    time_filtered, time_meta = _filter_by_time(all_claims, time_period, now=now)
    region_key = _normalize_region(scope)
    scoped = [c for c in time_filtered if _match_region(c, region_key) is not None]

    if domain:
        d_norm = domain.strip().lower()
        scoped = [c for c in scoped if (c.get("category") or "other").lower() == d_norm]
    if language:
        l_norm = language.strip().lower()
        scoped = [c for c in scoped if (c.get("language") or "en").lower() == l_norm]

    summary = _summarize_claims(scoped, evidence_count)
    freshness = _freshness_summary(scoped if scoped else all_claims, now=now)
    top_claims = sorted(
        scoped,
        key=lambda c: (int(c.get("severity") or 0), float(c.get("risk_score") or 0.0)),
        reverse=True,
    )[:5]

    return {
        "data_available": len(scoped) > 0,
        "geographic_scope": _REGION_DEFS.get(region_key, {}).get("canonical", scope or "Global"),
        "applied_filters": {
            "time_period": time_meta["time_period"],
            "scope": region_key,
            "domain": domain or None,
            "language": language or None,
        },
        "time_window": time_meta,
        "data_freshness": freshness,
        "sample_size": len(scoped),
        "total_stored_claims": len(all_claims),
        "metrics": summary,
        "top_claims": [_claim_brief(c) for c in top_claims],
        "data_source": "Neo4j (:Claim, :Review, :AuditEvent) + ChromaDB (misinformation_knowledge)",
        "methodology": {
            "severity_bands": "critical >= 8, high >= 6, medium >= 4, low < 4 (on 1-10 Claim Detector rubric)",
            "hitl_gate_threshold": f"severity >= {REVIEW_SEVERITY_THRESHOLD} and confidence >= 0.60",
            "containment_rate_formula": "approved / (approved + rejected) * 100",
            "spread_backend": GRAPH_BACKEND,
        },
        "limitations": [
            f"Neo4j query capped at {limit} newest claims.",
            "Observed TruthLens claims reflect ingested feeds and manual submissions, not population-adjusted incidence.",
        ] + (["No matching records found for the requested filters."] if not scoped else []),
    }


def get_geographic_analytics(
    *,
    region: str = "india",
    time_period: str = "all",
    compare_with: str = "",
    limit: int = 300,
) -> dict[str, Any]:
    all_claims = _get_claims_cached(limit=limit)
    evidence_count = _get_doc_count_cached()
    now = datetime.now(timezone.utc)
    time_filtered, time_meta = _filter_by_time(all_claims, time_period, now=now)

    def _inspect_one(reg: str) -> dict[str, Any]:
        key = _normalize_region(reg)
        spec = _REGION_DEFS.get(key)
        explicit: list[dict] = []
        proxy: list[dict] = []
        for c in time_filtered:
            basis = _match_region(c, key)
            if basis in ("explicit_mention", "global"):
                explicit.append(c)
            elif basis == "outlet_or_language_proxy":
                proxy.append(c)

        combined = explicit + proxy
        summary = _summarize_claims(combined, evidence_count)
        top = sorted(
            combined,
            key=lambda c: (int(c.get("severity") or 0), float(c.get("risk_score") or 0.0)),
            reverse=True,
        )[:5]
        return {
            "region": spec["canonical"] if spec else reg,
            "region_key": key,
            "level": spec["level"] if spec else "custom_query",
            "data_available": len(combined) > 0,
            "sample_size": len(combined),
            "denominator": len(time_filtered),
            "share_of_period_claims_pct": round((len(combined) / len(time_filtered)) * 100.0, 1) if time_filtered else 0.0,
            "match_breakdown": {
                "explicit_location_or_global_matches": len(explicit),
                "regional_outlet_or_language_proxy_matches": len(proxy),
            },
            "metrics": summary,
            "top_claims": [_claim_brief(c) for c in top],
            "population_adjusted": False,
            "coverage_note": (
                "Neo4j claims do not include structured GPS, state, or district columns. "
                "Regional matches combine explicit place mentions in claim/source text with "
                "Indian regional-language feed/outlet metadata where applicable."
            ),
            "limitations": (
                [f"No claims matching '{spec['canonical'] if spec else reg}' were found in the {time_meta['time_period']} dataset."]
                if not combined
                else []
            ),
        }

    primary = _inspect_one(region)
    result: dict[str, Any] = {
        "primary": primary,
        "time_window": time_meta,
        "data_freshness": _freshness_summary(time_filtered, now=now),
        "data_source": "Neo4j (:Claim, :Source) + RSS/News/YouTube ingestion metadata",
    }

    if compare_with.strip():
        secondary = _inspect_one(compare_with)
        result["comparison"] = secondary
        result["comparable"] = primary["data_available"] and secondary["data_available"]
        result["delta"] = {
            "claim_count_diff": primary["sample_size"] - secondary["sample_size"],
            "high_critical_diff": primary["metrics"]["flagged_high_critical"] - secondary["metrics"]["flagged_high_critical"],
        }

    # For national or global overviews, include honest India vs Global breakdown
    if primary["region_key"] in ("global", "india"):
        india_count = sum(1 for c in time_filtered if _match_region(c, "india") is not None)
        result["india_vs_total_in_window"] = {
            "india_matched_claims": india_count,
            "total_window_claims": len(time_filtered),
        }

    return result


def get_trend_analysis(
    *,
    time_period: str = "7d",
    scope: str = "global",
    limit: int = 300,
) -> dict[str, Any]:
    """Bucket claims identically to DashboardPage.tsx (24h=8x3h, 7d=7x1d, 30d=10x3d)."""
    all_claims = _get_claims_cached(limit=limit)
    now = datetime.now(timezone.utc)
    norm_period, _, _ = _parse_period(time_period)
    if norm_period not in ("24h", "7d", "30d"):
        norm_period = "7d"

    region_key = _normalize_region(scope)
    scoped = [c for c in all_claims if _match_region(c, region_key) is not None]

    if norm_period == "24h":
        bucket_count, span = 8, timedelta(hours=3)
    elif norm_period == "7d":
        bucket_count, span = 7, timedelta(days=1)
    else:
        bucket_count, span = 10, timedelta(days=3)

    buckets: list[dict[str, Any]] = []
    undated = 0
    for c in scoped:
        if _parse_claim_timestamp(c) is None:
            undated += 1

    for i in range(bucket_count - 1, -1, -1):
        end = now - i * span
        start = end - span
        count = 0
        high_count = 0
        for c in scoped:
            ts = _parse_claim_timestamp(c)
            if ts is None:
                continue
            if start <= ts <= end:
                count += 1
                if severity_band(c.get("severity")) in ("high", "critical"):
                    high_count += 1
        buckets.append({
            "label": end.strftime("%H:%M UTC") if norm_period == "24h" else end.strftime("%b %d"),
            "start": start.isoformat(),
            "end": end.isoformat(),
            "count": count,
            "high_critical_count": high_count,
        })

    total_in_window = sum(b["count"] for b in buckets)
    mid = len(buckets) // 2
    first_half = sum(b["count"] for b in buckets[:mid])
    second_half = sum(b["count"] for b in buckets[mid:])

    direction = "insufficient_data"
    if total_in_window > 0:
        if second_half > first_half:
            direction = "increasing"
        elif second_half < first_half:
            direction = "decreasing"
        else:
            direction = "stable"

    window_claims, _ = _filter_by_time(scoped, norm_period, now=now)
    top_domains = dict(Counter(c.get("category") or "other" for c in window_claims).most_common(5))

    return {
        "data_available": total_in_window > 0,
        "time_period": norm_period,
        "geographic_scope": _REGION_DEFS.get(region_key, {}).get("canonical", scope),
        "total_in_window": total_in_window,
        "undated_records_excluded": undated,
        "trend_direction": direction,
        "first_half_count": first_half,
        "second_half_count": second_half,
        "top_domains_in_window": top_domains,
        "buckets": buckets,
        "data_freshness": _freshness_summary(scoped, now=now),
        "methodology": "Time-bucketed counts matching DashboardPage.tsx using claim updated_at/created_at/published_at timestamps.",
    }


def get_claim_statistics(
    *,
    query: str = "",
    domain: str = "",
    severity: str = "",
    language: str = "",
    review_status: str = "",
    time_period: str = "all",
    limit: int = 10,
) -> dict[str, Any]:
    all_claims = _get_claims_cached(limit=300)
    now = datetime.now(timezone.utc)
    filtered, time_meta = _filter_by_time(all_claims, time_period, now=now)

    q = (query or "").strip().lower()
    if q:
        words = q.split()
        filtered = [
            c for c in filtered
            if all(
                w in " ".join(
                    str(c.get(f) or "")
                    for f in ("id", "claim", "original_text", "category", "post_source", "source", "detection_keywords")
                ).lower()
                for w in words
            )
        ]
    if domain:
        filtered = [c for c in filtered if (c.get("category") or "other").lower() == domain.strip().lower()]
    if severity:
        filtered = [c for c in filtered if severity_band(c.get("severity")) == severity.strip().lower()]
    if language:
        filtered = [c for c in filtered if (c.get("language") or "en").lower() == language.strip().lower()]
    if review_status:
        rs = review_status.strip().lower()
        if rs == "pending":
            filtered = [c for c in filtered if not c.get("review_status")]
        else:
            filtered = [c for c in filtered if (c.get("review_status") or "").lower() == rs]

    capped = max(1, min(25, int(limit or 10)))
    return {
        "data_available": len(filtered) > 0,
        "matching_count": len(filtered),
        "total_stored_claims": len(all_claims),
        "time_window": time_meta,
        "data_freshness": _freshness_summary(filtered, now=now),
        "summary": _summarize_claims(filtered, _get_doc_count_cached()),
        "claims": [_claim_brief(c) for c in filtered[:capped]],
    }


def _find_claim(claim_id_or_query: str, limit: int = 300) -> dict | None:
    target = (claim_id_or_query or "").strip()
    if not target:
        claims = _get_claims_cached(limit=1)
        return claims[0] if claims else None
    claims = _get_claims_cached(limit=limit)
    low = target.lower()
    for c in claims:
        if (c.get("id") or "").lower() == low or (c.get("claim") or "").lower() == low:
            return c
    words = low.split()
    for c in claims:
        hay = f"{c.get('claim', '')} {c.get('original_text', '')}".lower()
        if all(w in hay for w in words):
            return c
    return None


def get_origin_analysis(claim_id_or_query: str) -> dict[str, Any]:
    c = _find_claim(claim_id_or_query)
    if not c:
        return {"data_available": False, "error": f"No tracked claim matched '{claim_id_or_query}'."}
    timeline = _safe_json_list(c.get("origin_timeline"))
    return {
        "data_available": c.get("origin_status") is not None,
        "claim_id": c.get("id"),
        "claim": c.get("claim"),
        "origin_status": c.get("origin_status"),
        "earliest_source": c.get("source"),
        "origin_confidence": c.get("origin_confidence"),
        "first_seen": c.get("origin_first_seen"),
        "outlet_count": c.get("origin_outlet_count") or len(timeline),
        "origin_summary": c.get("origin_summary"),
        "timeline": timeline,
        "aliases": c.get("aliases") or [],
        "methodology": "Neo4j (:Claim)-[:REPORTED_BY]->(:Source) chronological provenance graph sorted by UTC timestamp.",
    }


def get_spread_analysis(claim_id_or_query: str) -> dict[str, Any]:
    c = _find_claim(claim_id_or_query)
    if not c:
        return {"data_available": False, "error": f"No tracked claim matched '{claim_id_or_query}'."}
    return {
        "data_available": c.get("spread_status") is not None,
        "claim_id": c.get("id"),
        "claim": c.get("claim"),
        "spread_status": c.get("spread_status"),
        "risk_score": c.get("risk_score"),
        "r0": c.get("spread_r0"),
        "current_reach_est": c.get("spread_current_reach"),
        "projected_6h_uncontained": c.get("spread_proj_uncontained"),
        "projected_6h_contained": c.get("spread_proj_contained"),
        "reduction_pct": c.get("spread_reduction_pct"),
        "velocity_outlets_per_day": c.get("spread_velocity"),
        "predicted_graph_nodes": c.get("predicted_reach"),
        "drivers": _safe_json_list(c.get("spread_drivers")),
        "graph_backend": GRAPH_BACKEND,
        "methodology": (
            "Deterministic feature-weighted risk formula (0.30 detector severity + 0.20 ingest suspicion + "
            "0.20 spread velocity + 0.15 outlet count + 0.15 detector confidence, scaled by 0.4 if not misinformation). "
            "Reach estimates use order-of-magnitude platform audience proxies, not measured impressions."
        ),
    }


def get_time_period_comparison(
    *,
    period_a: str = "7d",
    period_b: str = "previous_7d",
    scope: str = "global",
) -> dict[str, Any]:
    all_claims = _get_claims_cached(limit=300)
    evidence_count = count_documents()
    now = datetime.now(timezone.utc)
    region_key = _normalize_region(scope)
    scoped = [c for c in all_claims if _match_region(c, region_key) is not None]

    claims_a, meta_a = _filter_by_time(scoped, period_a, now=now)
    claims_b, meta_b = _filter_by_time(scoped, period_b, now=now)

    sum_a = _summarize_claims(claims_a, evidence_count)
    sum_b = _summarize_claims(claims_b, evidence_count)

    diff = sum_a["total_claims"] - sum_b["total_claims"]
    pct_change = round((diff / sum_b["total_claims"]) * 100.0, 1) if sum_b["total_claims"] > 0 else None

    return {
        "geographic_scope": _REGION_DEFS.get(region_key, {}).get("canonical", scope),
        "period_a": {"window": meta_a, "metrics": sum_a},
        "period_b": {"window": meta_b, "metrics": sum_b},
        "delta": {
            "total_claims_diff": diff,
            "total_claims_pct_change": pct_change,
            "high_critical_diff": sum_a["flagged_high_critical"] - sum_b["flagged_high_critical"],
        },
        "comparable": sum_a["total_claims"] > 0 and sum_b["total_claims"] > 0,
        "data_freshness": _freshness_summary(scoped, now=now),
        "limitations": [
            "Comparisons depend on claims ingested and persisted within each timestamp window.",
        ] + (["One or both windows have zero recorded claims."] if not (sum_a["total_claims"] and sum_b["total_claims"]) else []),
    }


def get_investigation_details(claim_id_or_query: str) -> dict[str, Any]:
    c = _find_claim(claim_id_or_query)
    if not c:
        return {"data_available": False, "error": f"No tracked claim matched '{claim_id_or_query}'."}

    claim_text = c.get("claim") or c.get("original_text") or ""
    audit = c.get("audit_trail") or []
    actions_executed = [a.get("action") for a in audit if a.get("action")]
    chain = verify_claim_chain(claim_text) if claim_text else {"valid": None}

    rag_meta = _safe_json_list(c.get("rag_source_meta"))
    rag_sources = _safe_json_list(c.get("rag_sources"))
    evidence_items = []
    for i, txt in enumerate(rag_sources):
        meta = rag_meta[i] if i < len(rag_meta) and isinstance(rag_meta[i], dict) else {}
        evidence_items.append({
            "publisher": meta.get("publisher") or "Evidence store",
            "published": meta.get("published") or "",
            "url": meta.get("url") or "",
            "source_type": meta.get("source_type") or "",
            "excerpt": str(txt)[:240],
        })

    agents_involved = []
    if c.get("detection_status") is not None:
        agents_involved.append("Claim Detector (Groq/fallback rubric)")
    if c.get("origin_status") is not None:
        agents_involved.append("Origin Tracer (Neo4j provenance graph)")
    if c.get("spread_status") is not None:
        agents_involved.append(f"Spread Predictor ({GRAPH_BACKEND})")
    if c.get("narrative_status") is not None:
        agents_involved.append("Narrative Drafter (ChromaDB RAG)")
    if c.get("review_status") or c.get("detection_status") == "review_required":
        agents_involved.append("Human-in-the-Loop Gate")

    return {
        "data_available": True,
        "brief": _claim_brief(c),
        "detector": {
            "is_misinformation": c.get("is_misinformation"),
            "severity": c.get("severity"),
            "confidence": c.get("detection_confidence"),
            "status": c.get("detection_status"),
            "rationale": c.get("detection_rationale") or "",
            "harm": c.get("detection_harm") or "",
            "techniques": _safe_json_list(c.get("detection_techniques")),
            "keywords": _safe_json_list(c.get("detection_keywords")),
        },
        "origin": {
            "status": c.get("origin_status"),
            "source": c.get("source"),
            "confidence": c.get("origin_confidence"),
            "first_seen": c.get("origin_first_seen"),
            "outlet_count": c.get("origin_outlet_count") or 0,
            "summary": c.get("origin_summary") or "",
            "timeline": _safe_json_list(c.get("origin_timeline")),
            "aliases": c.get("aliases") or [],
        },
        "spread": {
            "status": c.get("spread_status"),
            "risk_score": c.get("risk_score"),
            "r0": c.get("spread_r0"),
            "current_reach": c.get("spread_current_reach"),
            "projected_6h_uncontained": c.get("spread_proj_uncontained"),
            "projected_6h_contained": c.get("spread_proj_contained"),
            "reduction_pct": c.get("spread_reduction_pct"),
            "velocity_outlets_per_day": c.get("spread_velocity"),
            "drivers": _safe_json_list(c.get("spread_drivers")),
        },
        "narrative": {
            "status": c.get("narrative_status"),
            "confidence": c.get("narrative_confidence"),
            "text": c.get("narrative") or "",
            "evidence_count": len(evidence_items),
            "evidence": evidence_items,
        },
        "methodology": {
            "langgraph_stages_executed": agents_involved,
            "audit_actions_recorded": actions_executed,
            "audit_trail": audit,
            "audit_chain_integrity": chain,
        },
        "data_freshness": _freshness_summary([c]),
    }


def get_system_methodology_and_sources() -> dict[str, Any]:
    docs = list_documents(limit=1000)
    by_type = dict(Counter(d.get("source_type") or "seed" for d in docs))
    by_lang = dict(Counter(d.get("language") or "en" for d in docs))
    usage = claim_usage_by_evidence()
    return {
        "data_available": True,
        "ingestion_sources": get_source_status(),
        "evidence_store": {
            "total_documents": count_documents(),
            "by_source_type": by_type,
            "by_language": by_lang,
            "documents_cited_in_rebuttals": len(usage),
            "live_evidence_sources": evidence_fetcher.status(),
        },
        "llm_pipeline": groq_llm.llm_status(),
        "pipeline_architecture": [
            "1. Claim Detector (Groq LLM rubric, 1-10 severity, semantic deduplication via ChromaDB claim_index)",
            "2. Origin Tracer (Neo4j (:Claim)-[:REPORTED_BY]->(:Source) provenance graph + sightings search)",
            f"3. Spread Predictor (deterministic 5-feature risk model, graph backend={GRAPH_BACKEND})",
            "4. Evidence Fetcher & Narrative Drafter (ChromaDB RAG over vetted fact-checks + Truth Sandwich rebuttal)",
            f"5. Conditional HITL Gate (severity >= {REVIEW_SEVERITY_THRESHOLD} and confidence >= 0.60)",
        ],
    }
