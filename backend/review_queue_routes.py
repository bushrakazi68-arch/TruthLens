"""FastAPI routes for the separated Human Review & Voting desk and Django Admin report publishing."""

from __future__ import annotations

from typing import Any
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

try:
    import auth as auth_svc
    import review_queue as rq_svc
    from auth_routes import _require_admin_claims, _require_authenticated_claims
except ImportError:  # pragma: no cover
    from backend import auth as auth_svc
    from backend import review_queue as rq_svc
    from backend.auth_routes import _require_admin_claims, _require_authenticated_claims


user_router = APIRouter(prefix="/api/review-queue", tags=["review-queue"])
admin_review_router = APIRouter(prefix="/api/admin/review-queue", tags=["admin-review-queue"])


class CreateNewsItemRequest(BaseModel):
    headline: str
    topic: str = "General"
    source: str = "Journalist Desk"
    url: str = ""
    published_at: str = ""


class VoteNewsRequest(BaseModel):
    vote: str


class SubmitEvidenceRequest(BaseModel):
    summary: str
    source_url: str = ""
    stance: str = "context"
    topic: str = ""


class DraftReportRequest(BaseModel):
    selected_evidence_ids: list[str] = []
    verdict: str = "marked_claim"


class FinalizeReportRequest(BaseModel):
    verdict: str
    selected_evidence_ids: list[str] = []
    report_title: str
    report_summary: str
    report_body: str


def _require_professional_reviewer(request: Request, response: Response, *, require_edit: bool = False) -> dict[str, Any]:
    claims = _require_authenticated_claims(request, response)
    user = auth_svc.get_user_by_id(claims["sub"])
    if not user:
        raise HTTPException(status_code=401, detail="User account inactive.")
    allowed = user.get("allowed_features")
    if isinstance(allowed, list) and "human_review" not in allowed:
        raise HTTPException(
            status_code=403,
            detail="Only verified professionals or roles granted Human Review access can view and vote here.",
        )
    if require_edit:
        perms = user.get("feature_permissions")
        role_name = str(user.get("role") or "").strip().lower()
        if isinstance(perms, dict) and perms.get("human_review") == "view":
            raise HTTPException(
                status_code=403,
                detail="Your role has view-only permission for Human Review & Voting.",
            )
        if "reviewer" in role_name:
            raise HTTPException(
                status_code=403,
                detail="Reviewers cannot vote or submit evidence on live unclaimed news; view-only access is enforced.",
            )
    return user


def _optional_authenticated_user(request: Request, response: Response) -> dict[str, Any] | None:
    try:
        claims = _require_authenticated_claims(request, response)
        return auth_svc.get_user_by_id(claims["sub"])
    except HTTPException:
        return None


@user_router.get("/items")
def list_review_queue_items(request: Request, response: Response, sync_live: bool = False):
    user = _optional_authenticated_user(request, response)
    viewer_id = user["id"] if user else None
    items = rq_svc.list_unclaimed_news(viewer_id=viewer_id, sync_live=bool(sync_live and user))
    return {"items": items, "count": len(items), "can_contribute": bool(user)}


@user_router.post("/refresh-live")
def refresh_live_unclaimed_news(request: Request, response: Response):
    user = _require_professional_reviewer(request, response)
    added = rq_svc._sync_live_unclaimed_news(force=True)
    items = rq_svc.list_unclaimed_news(viewer_id=user["id"], sync_live=False)
    return {"synced": added, "items": items, "count": len(items)}


@user_router.post("/items")
def create_review_queue_item(payload: CreateNewsItemRequest, request: Request, response: Response):
    user = _require_professional_reviewer(request, response, require_edit=True)
    try:
        item = rq_svc.create_unclaimed_news(
            headline=payload.headline,
            topic=payload.topic,
            source=payload.source or user.get("organization") or "Journalist Desk",
            url=payload.url,
            published_at=payload.published_at,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": rq_svc.get_news_item(item["id"], viewer_id=user["id"])}


@user_router.post("/items/{news_id}/vote")
def vote_on_unclaimed_news(news_id: str, payload: VoteNewsRequest, request: Request, response: Response):
    user = _require_professional_reviewer(request, response, require_edit=True)
    try:
        item = rq_svc.cast_vote(news_id, user["id"], payload.vote)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


@user_router.post("/items/{news_id}/evidence")
def submit_journalist_evidence(news_id: str, payload: SubmitEvidenceRequest, request: Request, response: Response):
    user = _require_professional_reviewer(request, response, require_edit=True)
    try:
        item = rq_svc.submit_evidence(
            news_id=news_id,
            user=user,
            summary=payload.summary,
            source_url=payload.source_url,
            stance=payload.stance,
            topic=payload.topic,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


# ── Django Admin Endpoints ───────────────────────────────────────────────────

@admin_review_router.get("/items")
def admin_list_review_items(request: Request, response: Response):
    _require_admin_claims(request, response)
    items = rq_svc.list_unclaimed_news(viewer_id=None, sync_live=False)
    return {"items": items, "count": len(items)}


@admin_review_router.post("/items/{news_id}/draft-report")
def admin_draft_news_report(news_id: str, payload: DraftReportRequest, request: Request, response: Response):
    _require_admin_claims(request, response)
    try:
        draft = rq_svc.build_report_draft(
            news_id=news_id,
            selected_evidence_ids=payload.selected_evidence_ids,
            proposed_verdict=payload.verdict,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"draft": draft}


@admin_review_router.post("/items/{news_id}/finalize")
def admin_finalize_news_report(news_id: str, payload: FinalizeReportRequest, request: Request, response: Response):
    claims = _require_admin_claims(request, response)
    try:
        item = rq_svc.finalize_news_report(
            news_id=news_id,
            verdict=payload.verdict,
            selected_evidence_ids=payload.selected_evidence_ids,
            report_title=payload.report_title,
            report_summary=payload.report_summary,
            report_body=payload.report_body,
            admin_username=claims.get("name") or "admin",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item, "items": rq_svc.list_unclaimed_news(viewer_id=None, sync_live=False)}
