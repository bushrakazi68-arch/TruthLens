"""
Independent FastAPI routes for the Live Investigation Intelligence Engine.
Supports initial session startup, full inspection retrieval, SSE real-time
updates with Last-Event-ID resumption, manual refresh, monitoring toggle,
AI journalist chat, and Gemini Live voice briefing.
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Optional

from fastapi import APIRouter, Header, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from live_investigation.service import live_investigation_service
import security as sec_svc


router = APIRouter(prefix="/api/live-investigation", tags=["live-investigation"])


class StartInvestigationRequest(BaseModel):
    claim_id: str = Field(default="", max_length=120)
    headline: str = Field(..., min_length=3, max_length=600)
    original_text: str = Field(default="", max_length=4000)
    publisher: str = Field(default="", max_length=160)
    source_url: str = Field(default="", max_length=1000)
    published_at: str = Field(default="", max_length=120)


class MonitoringToggleRequest(BaseModel):
    enabled: bool = True


class ChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=1000)
    language: str = Field(default="en", max_length=20)


def _format_sse(event_type: str, data: dict, event_id: int | None = None) -> str:
    lines = []
    if event_id is not None:
        lines.append(f"id: {event_id}")
    lines.append(f"event: {event_type}")
    lines.append(f"data: {json.dumps(data, ensure_ascii=False, default=str)}")
    return "\n".join(lines) + "\n\n"


@router.post("/start")
def start_live_investigation(req: StartInvestigationRequest, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=True, allow_anonymous=True)
    try:
        session = live_investigation_service.start_or_resume(
            claim_id=req.claim_id,
            headline=req.headline,
            original_text=req.original_text,
            publisher=req.publisher,
            source_url=req.source_url,
            published_at=req.published_at,
        )
        return {"ok": True, "session": session}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/sessions/{session_id}")
def get_live_investigation_session(session_id: str, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=False, allow_anonymous=True)
    sess = live_investigation_service.store.get_full_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live investigation session not found")
    return {"ok": True, "session": sess}


@router.get("/by-claim/{claim_id}")
def get_live_investigation_by_claim(claim_id: str, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=False, allow_anonymous=True)
    sess = live_investigation_service.store.find_session_by_claim_or_headline(claim_id=claim_id)
    if not sess:
        return {"ok": True, "session": None}
    full = live_investigation_service.store.get_full_session(sess["session_id"])
    return {"ok": True, "session": full}


@router.post("/sessions/{session_id}/refresh")
def refresh_live_investigation(session_id: str, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=True, allow_anonymous=True)
    sess = live_investigation_service.store.get_session_raw(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live investigation session not found")
    accepted, message = live_investigation_service.refresh_now(session_id)
    return {"ok": accepted, "message": message}


@router.post("/sessions/{session_id}/monitoring")
def toggle_live_investigation_monitoring(session_id: str, req: MonitoringToggleRequest, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=True, allow_anonymous=True)
    sess = live_investigation_service.set_monitoring(session_id, req.enabled)
    if not sess:
        raise HTTPException(status_code=404, detail="Live investigation session not found")
    return {"ok": True, "session": sess}


@router.post("/sessions/{session_id}/chat")
def chat_live_investigation(session_id: str, req: ChatRequest, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=True, allow_anonymous=True)
    try:
        msg = live_investigation_service.answer_chat(
            session_id, req.question, language=req.language
        )
        return {"ok": True, "message": msg}
    except KeyError:
        raise HTTPException(status_code=404, detail="Live investigation session not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/sessions/{session_id}/brief")
def brief_live_investigation(session_id: str, request: Request, response: Response):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=False, allow_anonymous=True)
    return live_investigation_service.get_voice_brief(session_id)


@router.get("/sessions/{session_id}/stream")
async def stream_live_investigation(
    session_id: str,
    request: Request,
    response: Response,
    after_seq: int = 0,
    last_event_id: Optional[str] = Header(default=None),
):
    sec_svc.require_feature_access(request, response, "investigation", require_edit=False, allow_anonymous=True)
    sess = live_investigation_service.store.get_full_session(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Live investigation session not found")

    try:
        cursor = int(last_event_id) if last_event_id and last_event_id.isdigit() else int(after_seq)
    except Exception:
        cursor = 0

    async def event_generator():
        nonlocal cursor
        yield "retry: 3000\n\n"
        # Immediate full snapshot so reconnecting clients sync cleanly
        yield _format_sse("session_snapshot", sess)

        last_hb = time.monotonic()
        max_stream_seconds = 1800.0
        started = time.monotonic()

        while time.monotonic() - started < max_stream_seconds:
            if await request.is_disconnected():
                break
            events = await asyncio.to_thread(
                live_investigation_service.wait_for_events, session_id, cursor, 4.0
            )
            if events:
                for ev in events:
                    cursor = max(cursor, int(ev["seq"]))
                    yield _format_sse(ev["event_type"], ev["payload"], event_id=ev["seq"])
            elif time.monotonic() - last_hb >= 15.0:
                last_hb = time.monotonic()
                yield _format_sse("heartbeat", {"ts": time.time(), "session_id": session_id})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
