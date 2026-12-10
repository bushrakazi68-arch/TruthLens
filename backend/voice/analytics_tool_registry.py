"""
Safe, validated tool registry connecting Gemini Live tool calls to the
existing TruthLens analytics & investigation backend.

Every analytics tool is strictly read-only. Only `investigate_claim_text`
invokes the existing LangGraph investigation pipeline (`misinformation_graph`).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Callable

from agents.claim_detector import DetectorUnavailable
from ingestion.ingestion_manager import fetch_single_post
from ingestion.link_probe import probe_link
from voice import analytics_adapter as aa
from workflow.graph import _claim_id, misinformation_graph


def _investigate_claim_text(claim_text: str = "", source_url: str = "") -> dict[str, Any]:
    """Run a user-submitted rumour or URL through the existing LangGraph pipeline."""
    text = (claim_text or "").strip()
    url = (source_url or "").strip()
    link_info = None

    if url:
        link = probe_link(url)
        if not link.platform or "private or internal" in link.error:
            return {
                "data_available": False,
                "error": link.error or "The supplied link cannot be probed safely.",
            }
        link_info = link.as_dict()
        if not text:
            text = link.text

    if not text:
        return {
            "data_available": False,
            "error": "Provide the claim text or a valid public post URL to investigate.",
        }
    if len(text) > 2000:
        text = text[:2000]

    if link_info:
        post = fetch_single_post(
            text,
            source=link_info.get("platform") or "manual",
            url=link_info.get("url") or url,
            author=link_info.get("author") or "",
            published_at=link_info.get("published_at") or "",
        )
        post["source"] = link_info.get("site_name") or link_info.get("platform") or "manual"
    else:
        post = fetch_single_post(text, source="voice_assistant")

    post["find_sightings"] = True

    graph_state = {
        "text": post["text"],
        "post_source": post.get("source", ""),
        "platform": post.get("platform", "") or "manual",
        "url": post.get("url", ""),
        "author": post.get("author", ""),
        "published_at": post.get("published_at", ""),
        "suspicion_score": float(post.get("suspicion_score", 0.0)),
        "language": post.get("language", ""),
        "find_sightings": True,
    }

    try:
        result = misinformation_graph.invoke(graph_state)
    except DetectorUnavailable as e:
        return {
            "data_available": False,
            "error": f"Claim Detector unavailable: {e}",
        }
    except Exception as e:
        return {
            "data_available": False,
            "error": f"Investigation pipeline failed: {type(e).__name__}: {e}",
        }

    status = result.get("detection_status")
    aa.invalidate_analytics_cache()
    if status == "dropped":
        return {
            "data_available": True,
            "investigated": True,
            "dropped": True,
            "claim_tested": result.get("claim") or text,
            "original_text": text,
            "is_misinformation": result.get("is_misinformation"),
            "severity": result.get("severity"),
            "confidence": result.get("detection_confidence"),
            "suspicion_score": post.get("suspicion_score", 0.0),
            "language": post.get("language") or "en",
            "drop_code": result.get("detection_drop_code"),
            "drop_reason": result.get("detection_drop_reason"),
            "rationale": result.get("detection_rationale"),
            "data_freshness": {"queried_at": datetime.now(timezone.utc).isoformat()},
            "methodology": {
                "langgraph_stages_executed": ["Claim Detector (Groq/fallback rubric)"],
                "dropped_at_stage": "Claim Detector",
                "stages_skipped": ["Origin Tracer", "Spread Predictor", "Narrative Drafter", "HITL Gate"],
            },
        }

    canonical = result.get("claim") or text
    claim_id = _claim_id(canonical)
    details = aa.get_investigation_details(claim_id)
    details["investigated"] = True
    details["dropped"] = False
    details["freshly_executed_pipeline"] = True
    return details


TOOL_HANDLERS: dict[str, Callable[..., dict[str, Any]]] = {
    "get_current_analytics": lambda args: aa.get_current_analytics(
        time_period=str(args.get("time_period") or "all"),
        scope=str(args.get("scope") or "global"),
        domain=str(args.get("domain") or ""),
        language=str(args.get("language") or ""),
    ),
    "get_geographic_analytics": lambda args: aa.get_geographic_analytics(
        region=str(args.get("region") or "india"),
        time_period=str(args.get("time_period") or "all"),
        compare_with=str(args.get("compare_with") or ""),
    ),
    "get_trend_analysis": lambda args: aa.get_trend_analysis(
        time_period=str(args.get("time_period") or "7d"),
        scope=str(args.get("scope") or "global"),
    ),
    "get_claim_statistics": lambda args: aa.get_claim_statistics(
        query=str(args.get("query") or ""),
        domain=str(args.get("domain") or ""),
        severity=str(args.get("severity") or ""),
        language=str(args.get("language") or ""),
        review_status=str(args.get("review_status") or ""),
        time_period=str(args.get("time_period") or "all"),
        limit=int(args.get("limit") or 10),
    ),
    "get_origin_analysis": lambda args: aa.get_origin_analysis(
        claim_id_or_query=str(args.get("claim_id_or_query") or ""),
    ),
    "get_spread_analysis": lambda args: aa.get_spread_analysis(
        claim_id_or_query=str(args.get("claim_id_or_query") or ""),
    ),
    "get_time_period_comparison": lambda args: aa.get_time_period_comparison(
        period_a=str(args.get("period_a") or "7d"),
        period_b=str(args.get("period_b") or "previous_7d"),
        scope=str(args.get("scope") or "global"),
    ),
    "get_investigation_details": lambda args: aa.get_investigation_details(
        claim_id_or_query=str(args.get("claim_id_or_query") or ""),
    ),
    "get_system_methodology_and_sources": lambda _args: aa.get_system_methodology_and_sources(),
    "investigate_claim_text": lambda args: _investigate_claim_text(
        claim_text=str(args.get("claim_text") or ""),
        source_url=str(args.get("source_url") or ""),
    ),
}


def execute_tool(name: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
    """Validate tool name and execute it safely without mutating existing business rules."""
    handler = TOOL_HANDLERS.get(name)
    if handler is None:
        raise ValueError(f"Unknown or unauthorized voice tool: {name}")
    safe_args = args if isinstance(args, dict) else {}
    return handler(safe_args)
