"""FastAPI routes exposing read-only voice analytics and tool execution."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from voice import analytics_adapter as aa
from voice.analytics_tool_registry import TOOL_HANDLERS, execute_tool

router = APIRouter(prefix="/api/voice", tags=["voice-intelligence"])


class ToolExecuteRequest(BaseModel):
    tool_name: str = Field(..., min_length=1, max_length=80)
    arguments: dict[str, Any] = Field(default_factory=dict)


@router.get("/analytics/overview")
def voice_analytics_overview(
    time_period: str = "all",
    scope: str = "global",
    domain: str = "",
    language: str = "",
):
    return aa.get_current_analytics(
        time_period=time_period,
        scope=scope,
        domain=domain,
        language=language,
    )


@router.get("/analytics/geography")
def voice_analytics_geography(
    region: str = "india",
    time_period: str = "all",
    compare_with: str = "",
):
    return aa.get_geographic_analytics(
        region=region,
        time_period=time_period,
        compare_with=compare_with,
    )


@router.get("/analytics/trends")
def voice_analytics_trends(time_period: str = "7d", scope: str = "global"):
    return aa.get_trend_analysis(time_period=time_period, scope=scope)


@router.get("/tools")
def list_voice_tools():
    return {"tools": sorted(TOOL_HANDLERS.keys())}


@router.post("/tools/execute")
def execute_voice_tool(req: ToolExecuteRequest):
    if req.tool_name not in TOOL_HANDLERS:
        raise HTTPException(status_code=403, detail=f"Tool '{req.tool_name}' is not authorized.")
    try:
        result = execute_tool(req.tool_name, req.arguments)
        return {"ok": True, "tool_name": req.tool_name, "result": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Tool execution error: {type(e).__name__}: {e}")
