import sys

# Windows consoles default to cp1252; ingestion/agents log unicode. Make
# stdout/stderr UTF-8 so a log line can never crash a request.
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

from fastapi import FastAPI, BackgroundTasks, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from agents.narrative_drafter import draft_narrative
from agents.claim_detector import DetectorUnavailable, detect_claim
from agents.origin_tracer import trace_origin
from agents.spread_predictor import predict_spread
from graph.neo4j_client import (
    create_claim_node,
    save_review,
    get_review,
    create_audit_event,
    list_claims,
    verify_claim_chain,
)
from workflow.graph import misinformation_graph, _claim_id
from ingestion.ingestion_manager import (
    PULL_LANGUAGES,
    fetch_all_posts,
    fetch_posts_by_language,
    fetch_single_post,
    get_source_status,
    mark_seen,
)
from storage.vector_store import (
    add_document, list_documents, count_documents, classify_domain, SOURCE_USER,
)
from ingestion import evidence_fetcher
from ingestion.link_probe import probe_link, to_iso
from ingestion.media_extractor import (
    MAX_UPLOAD_BYTES,
    build_pipeline_input_text,
    extract_submission,
)
from language import (
    CORE_LANGUAGES, LANGUAGE_NAMES as PULL_LANGUAGE_LABELS, PULL_ORDER, SUPPORTED, detect_language,
)
from translate import translate_text, translate_fields, translate_batch, LANGUAGE_NAMES
from graph.neo4j_client import claim_usage_by_evidence, upsert_claim
from datetime import datetime, timezone
from pull_job import PullJob, PullError
import base64
from voice.analytics_adapter import (
    get_investigation_details,
    invalidate_analytics_cache,
)
import llm as groq_llm
import json
import time
import os
import threading
from contextlib import asynccontextmanager
from voice.routes import router as voice_router


from live_investigation.routes import router as live_investigation_router
from telegram_bot import (
    maybe_start_telegram_bot,
    stop_telegram_bot,
    telegram_router,
)
from auth_routes import router as auth_router, admin_router
import security as sec_svc
from review_queue_routes import (
    admin_review_router,
    user_router as review_queue_user_router,
)

# Below this many documents the RAG store counts as empty and is re-seeded.
SEED_MIN_DOCS = 10

# Cleared while the evidence store is being seeded at boot. Seeding embeds thousands of
# documents, which is the process's busiest moment for memory; running a pull or an
# injected claim on top of it is what can push a 512 MB host over its limit. Heavy
# requests wait here (bounded) instead. Set when no seeding is running, which is the
# normal case: the corpus is baked into the image.
_seeding_idle = threading.Event()
_seeding_idle.set()
SEED_WAIT_S = float(os.getenv("SEED_WAIT_S", "90"))


def wait_for_seeding(timeout: float | None = None) -> bool:
    """Block until boot seeding is finished. True if it is idle, False if the wait ran out.

    A timeout is not an error: the caller carries on, just without having been spared
    the overlap."""
    return _seeding_idle.wait(SEED_WAIT_S if timeout is None else timeout)


def _run_seeding() -> None:
    try:
        _seed_evidence_worker()
    finally:
        _seeding_idle.set()


def _seed_evidence_worker():
    """Fill the RAG store from fact-check feeds. Never raises."""
    try:
        from storage import seed_evidence
        print("[seed] evidence store is empty - seeding in the background")
        added = seed_evidence.seed()
        added += seed_evidence.seed_topics()
        print(f"[seed] done: {added} new documents, store now holds {count_documents()}")
    except Exception as e:  # a seeding failure must never take the API down
        print(f"[seed] failed: {e}")


def maybe_start_seeding() -> bool:
    """
    Seed the evidence store in a background thread when it is (nearly) empty.

    Hosts with an ephemeral disk (Render's free tier) start every boot with an
    empty store. Seeding runs INSIDE the API process, after it is already
    serving, so it neither delays the web port opening nor adds a third
    process's worth of memory. Set SEED_ON_START=0 to disable.
    """
    if os.getenv("SEED_ON_START", "1") == "0":
        return False
    try:
        if count_documents() >= SEED_MIN_DOCS:
            return False
    except Exception:
        return False
    _seeding_idle.clear()
    try:
        threading.Thread(target=_run_seeding, name="evidence-seed", daemon=True).start()
    except Exception:
        _seeding_idle.set()         # the thread never started: nothing to wait for
        raise
    return True


def _start_pull_for_bot(spec: str = "core") -> dict:
    sources = dict(
        include_news=True,
        include_youtube=True,
        include_rss=True,
        include_twitter=False,
        include_telegram=False,
        include_reddit=False,
        include_tiktok=False,
    )
    try:
        langs, mode = _choose_pull_languages(spec)
    except ValueError as e:
        return {"started": False, "error": str(e)}
    target = _claims_target_per_language(len(langs))
    started, snapshot = pull_job.start(
        lambda job: _run_pull(job, sources, 0, target, langs, mode)
    )
    return {"started": started, "already_running": not started, "job": snapshot}


def telegram_runtime_hooks() -> dict:
    return {
        "wait_for_seeding": wait_for_seeding,
        "pull_status": lambda: pull_job.snapshot(),
        "pull_report": lambda: pull_job.report(),
        "ingest_languages": _get_ingest_languages,
        "start_pull": _start_pull_for_bot,
        "refresh_claim_evidence": _redraft_with_live_evidence,
        "start_bulk_evidence_refresh": lambda: _start_bulk_evidence_refresh(all_claims=False),
        "evidence_refresh_status": refresh_all_evidence_status,
    }


@asynccontextmanager
async def lifespan(_app):
    maybe_start_seeding()
    maybe_start_telegram_bot(**telegram_runtime_hooks())
    try:
        yield
    finally:
        stop_telegram_bot()


app = FastAPI(
    title="Misinformation Containment System",
    description="Multi-Agent Misinformation Detection & Response Platform",
    version="1.0.0",
    lifespan=lifespan,
)

# Allow the frontend adapter (server.ts on :3000) and local tools to call us.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

sec_svc.install_log_redaction()
app.middleware("http")(sec_svc.rate_limit_middleware)


@app.exception_handler(Exception)
async def safe_global_exception_handler(_request: Request, exc: Exception):
    import logging
    logging.getLogger("truthlens.security").error("Unhandled server error: %s", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"detail": "An unexpected internal error occurred. Please try again."},
    )

# ─── Health Check ────────────────────────────────────────────
app.include_router(voice_router)

app.include_router(live_investigation_router)
app.include_router(telegram_router)
app.include_router(auth_router)
app.include_router(admin_router)
app.include_router(review_queue_user_router)
app.include_router(admin_review_router)


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "misinformation-containment-backend"
    }


def _graph_input(post: dict) -> dict:
    """Build the LangGraph state from an ingested post, carrying its
    source metadata so the pipeline can label + trace it."""
    return {
        "text": post["text"],
        "post_source": post.get("source", ""),
        "platform": post.get("platform", "") or "manual",
        "url": post.get("url", ""),
        "author": post.get("author", ""),
        "published_at": post.get("published_at", ""),
        "suspicion_score": float(post.get("suspicion_score", 0.0)),
        "language": post.get("language", ""),
        "find_sightings": bool(post.get("find_sightings", False)),
    }


# ─── Manual single post ingest ───────────────────────────────
@app.post("/api/ingest")
def ingest_single_post(
    request: Request,
    response: Response,
    text: str = "",
    source: str = "manual",
    url: str = "",
    author: str = "",
    published_at: str = "",
):
    """
    Manually submit a single post into the pipeline.
    Runs the real multi-agent graph and persists the result in Neo4j.

    `url` is the link to the post. With it the Origin Tracer knows the platform,
    the account or outlet and (when the page says) the time, and the text can be
    left empty: the page's title and description are used. The web is also
    searched for other places that carried the claim, so the chain has an
    earliest sighting to point at.
    """
    sec_svc.require_feature_access(
        request, response, "submit_claim", require_edit=True, allow_anonymous=True
    )
    wait_for_seeding()
    text = (text or "").strip()
    link = None
    posted = ""
    if published_at.strip():
        posted = to_iso(published_at)
        if not posted:
            raise HTTPException(status_code=422, detail="The posting time was not understood. "
                                "Use a date and time such as 2026-12-08 14:30.")
    if url.strip():
        link = probe_link(url)
        if not link.platform or "private or internal" in link.error:
            raise HTTPException(status_code=422, detail=link.error or "That link cannot be used.")
        if not text:
            text = link.text
    if not text:
        detail = "Enter the claim text, or a link to the post."
        if link and link.error:
            detail = f"{link.error}. Paste the post's text instead."
        raise HTTPException(status_code=422, detail=detail)

    if link:
        # The link says where it is; the person's "label as source" is only a fallback.
        post = fetch_single_post(text, source=link.platform, url=link.url,
                                 author=author.strip() or link.author,
                                 published_at=posted or link.published_at)
        post["source"] = link.site_name or link.platform
    else:
        post = fetch_single_post(text, source=source, author=author.strip(), published_at=posted)
    post["find_sightings"] = True

    result = misinformation_graph.invoke(_graph_input(post))
    claim_text = result.get("claim") or post["text"]
    return {
        "claim_id": _claim_id(claim_text),
        "post": post,
        "link": link.as_dict() if link else None,
        "pipeline_result": result
    }


@app.post("/api/ingest/media")
def ingest_media_and_verify(payload: dict, request: Request, response: Response):
    """
    Extraction middleware layer between uploaded media/files (image, video, audio,
    PDF, DOC/DOCX, CSV/TXT/JSON) or pasted links and TruthLens's 4 core LangGraph agents.
    Runs extraction + AI-generation check first, then feeds extracted content through
    the exact same `misinformation_graph.invoke(...)` workflow.
    """
    sec_svc.require_feature_access(
        request, response, "upload_verify", require_edit=True, allow_anonymous=True
    )
    wait_for_seeding()
    filename = str(payload.get("filename") or "").strip()[:240]
    mime_type = str(payload.get("mimeType") or payload.get("mime_type") or "").strip()[:120]
    data_b64 = str(payload.get("dataBase64") or payload.get("data_base64") or "").strip()
    url = str(payload.get("url") or "").strip()
    note = str(payload.get("note") or payload.get("text") or "").strip()
    source = str(payload.get("source") or "upload").strip() or "upload"
    author = str(payload.get("author") or "").strip()
    published_at = str(payload.get("publishedAt") or payload.get("published_at") or "").strip()

    raw_bytes = None
    if data_b64:
        if "," in data_b64[:80] and data_b64.startswith("data:"):
            data_b64 = data_b64.split(",", 1)[1]
        try:
            raw_bytes = base64.b64decode(data_b64, validate=True)
        except Exception:
            raise HTTPException(status_code=422, detail="Uploaded file data was not valid base64.")
        if len(raw_bytes) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB maximum upload limit.",
            )

    link = None
    posted = ""
    if published_at:
        posted = to_iso(published_at)
        if not posted:
            raise HTTPException(status_code=422, detail="Could not parse the provided publish time.")

    if url:
        link = probe_link(url)
        if not link.platform or "private or internal" in link.error:
            raise HTTPException(status_code=422, detail=link.error or "That source URL cannot be inspected.")

    extracted = extract_submission(
        raw_bytes=raw_bytes,
        filename=filename,
        mime_type=mime_type,
        note=note,
        link_title=link.title if link else "",
        link_text=link.text if link else "",
        link_url=link.url if link else url,
    )
    if not extracted.ok:
        raise HTTPException(status_code=422, detail=extracted.error or "Extraction failed for uploaded content.")

    pipeline_text = build_pipeline_input_text(extracted, note)
    if not pipeline_text.strip():
        raise HTTPException(status_code=422, detail="No verifiable text, speech, or visual claims could be extracted.")

    effective_source = (
        (link.site_name or link.platform)
        if link
        else (f"{source}:{extracted.input_kind}" if source == "upload" else source)
    )
    post = fetch_single_post(
        pipeline_text,
        source=link.platform if link else effective_source,
        url=link.url if link else url,
        author=author or (link.author if link else ""),
        published_at=posted or (link.published_at if link else ""),
    )
    post["source"] = link.site_name or link.platform if link else effective_source
    if extracted.detected_language:
        post["language"] = extracted.detected_language
    # File uploads without a pasted URL skip the 20s synchronous web sightings crawl so evaluation stays fast
    post["find_sightings"] = bool(link)

    result = misinformation_graph.invoke(_graph_input(post))
    invalidate_analytics_cache()

    is_dropped = result.get("detection_status") == "dropped"
    canonical_claim = result.get("claim") or post["text"]
    claim_id = None if is_dropped else _claim_id(canonical_claim)

    if is_dropped:
        verdict = "verified_factual_or_benign"
        voice_evidence = {
            "data_available": True,
            "investigated": True,
            "dropped": True,
            "claim_tested": canonical_claim,
            "original_text": pipeline_text,
            "is_misinformation": bool(result.get("is_misinformation", False)),
            "severity": result.get("severity", 1),
            "confidence": result.get("detection_confidence", 0.0),
            "suspicion_score": float(post.get("suspicion_score", 0.0)),
            "language": post.get("language") or extracted.detected_language or "en",
            "drop_code": result.get("detection_drop_code") or "not_misinformation",
            "drop_reason": result.get("detection_drop_reason") or "Factual / ordinary content below misinformation threshold.",
            "rationale": result.get("detection_rationale") or "",
            "extraction": extracted.as_dict(),
        }
    else:
        det_status = result.get("detection_status") or "tracked"
        verdict = "review_required" if det_status == "review_required" else "misinformation_flagged"
        voice_evidence = get_investigation_details(claim_id)
        voice_evidence["extraction"] = extracted.as_dict()

    return {
        "success": True,
        "claim_id": claim_id,
        "dropped": is_dropped,
        "verdict": verdict,
        "extraction": extracted.as_dict(),
        "post": post,
        "link": link.as_dict() if link else None,
        "pipeline_result": result,
        "voice_evidence": voice_evidence,
    }


# ─── List every processed claim (real Neo4j history) ─────────
@app.get("/api/claims")
def get_claims(request: Request, response: Response, limit: int = 100):
    """
    Return all claims processed so far, newest first, with their
    persisted detector / origin / spread / narrative fields, review
    decision and audit trail.
    """
    sec_svc.require_feature_access(
        request,
        response,
        (
            "dashboard",
            "live_claims",
            "investigation",
            "spread_intelligence",
            "evidence_review",
            "human_review",
            "counter_narrative",
        ),
        require_edit=False,
        allow_anonymous=True,
    )
    claims = list_claims(limit=limit)
    review_queue = [
        c for c in claims
        if c.get("detection_status") == "review_required" and not c.get("review_status")
    ]
    dispatched = [c for c in claims if c.get("review_status") == "approved"]
    return {
        "claims": claims,
        "metrics": {
            "activeIncidentsCount": len(claims),
            "gatedReviewQueueLength": len(review_queue),
            "dispatchesTodayCount": len(dispatched),
        },
    }


# ─── RAG evidence store (real Chroma vector DB) ──────────────
@app.get("/api/evidence")
def get_evidence(request: Request, response: Response, limit: int = 1000):
    """
    List the evidence documents indexed in the vector store (the same store the
    Narrative Drafter retrieves from): live evidence fetched for claims, the
    seeded fact-checks and anything a person injected.
    """
    sec_svc.require_feature_access(
        request,
        response,
        ("evidence_review", "counter_narrative", "human_review", "dashboard"),
        require_edit=False,
        allow_anonymous=True,
    )
    docs = list_documents(limit=limit)

    # Link each document back to the claims whose counter-narrative actually
    # used it, so the UI can say "this evidence rebuts these claims".
    usage = claim_usage_by_evidence()
    for d in docs:
        d["used_by"] = usage.get(d["id"], [])

    by_type: dict = {}
    for d in docs:
        by_type[d["source_type"]] = by_type.get(d["source_type"], 0) + 1

    return {
        "count": count_documents(),
        "documents": docs,
        "by_source_type": by_type,
        # What live evidence can currently draw on (feeds, NewsAPI budget, Fact Check key).
        "sources": evidence_fetcher.status(),
    }


@app.post("/api/evidence")
def add_evidence(
    request: Request,
    response: Response,
    text: str,
    doc_id: str = "",
    url: str = "",
    publisher: str = "",
    domain: str = "",
):
    """Index a piece of evidence a person typed in (optionally with its source link)."""
    actor = sec_svc.require_feature_access(
        request, response, "evidence_review", require_edit=True, allow_anonymous=True
    )
    text = text.strip()
    if not text:
        return {"ok": False, "error": "text is required"}
    new_id = doc_id.strip() or f"doc-{_claim_id(text)}"
    add_document(
        new_id, text,
        publisher=publisher.strip() or "Added by you",
        domain=domain.strip() or classify_domain(text),
        source_type=SOURCE_USER,
        url=url.strip(),
        language=detect_language(text),
        fetched_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        origin="manual",
    )
    sec_svc.record_system_audit(
        actor=(actor or {}).get("email") or (actor or {}).get("name") or "anonymous",
        role=(actor or {}).get("role") or "anonymous",
        action="evidence.create",
        target=new_id,
        details=f"Indexed evidence document ({len(text)} chars)",
        ip=sec_svc.client_ip_from_request(request),
    )
    return {"ok": True, "id": new_id, "count": count_documents()}


def _redraft_with_live_evidence(claim: dict) -> dict:
    """
    Fetch live evidence for an already-stored claim and write a fresh
    counter-narrative from it. Returns a summary; raises only if the claim has
    no text. A model failure is reported in the summary, not raised, so the
    evidence that WAS found is still kept.
    """
    text = (claim.get("claim") or claim.get("original_text") or "").strip()
    if not text:
        raise ValueError("claim has no text")
    original = claim.get("original_text") or text
    language = claim.get("language") or detect_language(original)

    found = evidence_fetcher.gather_live_evidence(
        text, original, language,
        exclude_urls={claim.get("url", "")},
    )
    summary = {
        "claim_id": claim.get("id"), "live_found": len(found.docs),
        "by_origin": found.counts, "errors": found.errors,
        "narrative_status": claim.get("narrative_status") or "none", "drafted": False,
    }

    try:
        result = draft_narrative(text, found.docs)
    except Exception as e:
        summary["narrative_error"] = str(e)[:200]
        return summary

    used_ids = set(result.source_ids)
    used_live = [d for d in found.docs if d["id"] in used_ids]
    evidence_fetcher.store_live_evidence(used_live, domain=claim.get("category") or "")

    upsert_claim(text, {
        "narrative": result.narrative,
        "narrative_confidence": float(result.confidence),
        "narrative_status": result.status,
        "rag_sources": json.dumps(result.sources),
        "rag_source_ids": json.dumps(result.source_ids),
        "rag_source_count": len(result.sources),
        "rag_source_meta": json.dumps(result.source_meta),
        "evidence_live_count": len(used_live),
    })
    create_audit_event(
        text, "evidence_refreshed",
        f"{len(found.docs)} candidate evidence document(s) found live on request; counter-narrative "
        f"{'redrafted from ' + str(len(result.sources)) + ' source(s)' if result.status == 'drafted' else 'still has no supporting evidence'}",
    )
    summary.update(narrative_status=result.status, drafted=result.status == "drafted",
                   sources=len(result.sources))
    return summary


@app.post("/api/claims/{claim_id}/evidence/refresh")
def refresh_claim_evidence(claim_id: str, request: Request, response: Response):
    """Look for fresh evidence for one claim and redraft its counter-narrative from it."""
    sec_svc.require_feature_access(
        request,
        response,
        ("evidence_review", "counter_narrative", "human_review"),
        require_edit=True,
        allow_anonymous=True,
    )
    match = [c for c in list_claims(limit=300) if c.get("id") == claim_id]
    if not match:
        raise HTTPException(status_code=404, detail="claim not found")
    try:
        return _redraft_with_live_evidence(match[0])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


# Bulk refresh: one background run at a time, walked through sequentially so it
# never competes with itself for the model's rate limit.
_evidence_run = {"state": "idle", "total": 0, "done": 0, "found": 0, "drafted": 0, "failed": 0,
                 "started_at": "", "finished_at": "", "error": ""}
_evidence_run_lock = threading.Lock()


def _bulk_refresh_worker(claims: list):
    consecutive_failures = 0
    for c in claims:
        try:
            out = _redraft_with_live_evidence(c)
            _evidence_run["found"] += out["live_found"]
            _evidence_run["drafted"] += 1 if out["drafted"] else 0
            if out.get("narrative_error"):
                raise RuntimeError(out["narrative_error"])
            consecutive_failures = 0
        except Exception as e:
            _evidence_run["failed"] += 1
            consecutive_failures += 1
            _evidence_run["error"] = str(e)[:200]
            if consecutive_failures >= 3:   # quota gone or the model is down: stop burning time
                break
        finally:
            _evidence_run["done"] += 1
    _evidence_run.update(state="done", finished_at=datetime.now(timezone.utc).isoformat())


def _start_bulk_evidence_refresh(all_claims: bool = False) -> dict:
    with _evidence_run_lock:
        if _evidence_run["state"] == "running":
            return {**_evidence_run, "started": False}
        claims = [
            c for c in list_claims(limit=300)
            if all_claims or c.get("narrative_status") != "drafted"
        ]
        _evidence_run.update(
            state="running" if claims else "done", total=len(claims), done=0, found=0,
            drafted=0, failed=0, error="", finished_at="",
            started_at=datetime.now(timezone.utc).isoformat(),
        )
        if claims:
            threading.Thread(target=_bulk_refresh_worker, args=(claims,),
                             name="evidence-refresh", daemon=True).start()
    return {**_evidence_run, "started": bool(claims)}


@app.post("/api/evidence/refresh")
def refresh_all_evidence(request: Request, response: Response, all_claims: bool = False):
    """
    Fetch live evidence for the claims that have no counter-narrative yet (or
    for every claim with all_claims=true) and redraft them. Runs in the background.
    """
    sec_svc.require_feature_access(
        request,
        response,
        ("evidence_review", "counter_narrative"),
        require_edit=True,
        allow_anonymous=True,
    )
    return _start_bulk_evidence_refresh(all_claims=all_claims)


@app.get("/api/evidence/refresh/status")
def refresh_all_evidence_status(request: Request, response: Response):
    sec_svc.require_feature_access(
        request,
        response,
        ("evidence_review", "counter_narrative", "dashboard"),
        require_edit=False,
        allow_anonymous=True,
    )
    return dict(_evidence_run)


# ─── Publish an approved counter-narrative ───────────────────
@app.post("/api/claims/{claim_id}/publish")
def publish_narrative(
    claim_id: str,
    request: Request,
    response: Response,
    channel: str = "internal_register",
):
    """
    Record that a reviewer released this counter-narrative.

    NOTE: this does NOT transmit anything to any external or government
    body. It only writes the decision and its timestamp into Neo4j so the
    audit trail shows who released what and when. Wiring a real outbound
    channel (PIB Fact Check, X Community Notes, a public page) is a
    separate, deliberate step.
    """
    actor = sec_svc.require_feature_access(
        request, response, "counter_narrative", require_edit=True, allow_anonymous=True
    )
    claim_text = claim_id
    existing = [c for c in list_claims(limit=300) if c.get("id") == claim_id]
    if existing:
        claim_text = existing[0].get("text") or claim_id

    published_at = datetime.now(timezone.utc).isoformat()
    upsert_claim(claim_text, {
        "published_at": published_at,
        "published_channel": channel,
    })
    create_audit_event(
        claim_text,
        "narrative_published",
        f"Counter-narrative released to '{channel}' by a reviewer. "
        "Recorded locally; no external submission was made.",
    )
    sec_svc.record_system_audit(
        actor=(actor or {}).get("email") or (actor or {}).get("name") or "reviewer",
        role=(actor or {}).get("role") or "anonymous",
        action="claim.publish",
        target=claim_id,
        details=f"Published counter-narrative to channel '{channel}'",
        ip=sec_svc.client_ip_from_request(request),
    )
    return {
        "ok": True,
        "claim_id": claim_id,
        "channel": channel,
        "published_at": published_at,
        "transmitted_externally": False,
    }


# ─── Available ingestion sources ─────────────────────────────
@app.get("/api/sources")
def list_sources(request: Request, response: Response):
    """
    Report every ingestion source and whether its API key is configured.
    `live` connectors run today; the rest are staged scaffolds.
    """
    sec_svc.require_feature_access(
        request,
        response,
        ("pull_live", "dashboard", "live_claims", "evidence_review"),
        require_edit=False,
        allow_anonymous=True,
    )
    return {"sources": get_source_status()}


# ─── Bulk ingest from all sources ────────────────────────────
@app.post("/api/ingest/bulk")
def ingest_bulk(
    request: Request,
    response: Response,
    include_news: bool = True,
    include_youtube: bool = True,
    include_rss: bool = True,
    include_twitter: bool = False,
    include_telegram: bool = False,
    include_reddit: bool = False,
    include_tiktok: bool = False,
    max_total: int = 10
):
    """
    Fetch posts from all connected sources, keep the `max_total` most
    suspicious (heuristic score), and run those through the full pipeline.
    Pass max_total=0 to process every fetched post.

    The social sources are off by default; set their flag to true
    once the matching API key is present in backend/.env.
    """
    sec_svc.require_feature_access(
        request, response, "pull_live", require_edit=True, allow_anonymous=True
    )
    wait_for_seeding()
    posts = fetch_all_posts(
        include_news=include_news,
        include_youtube=include_youtube,
        include_rss=include_rss,
        include_twitter=include_twitter,
        include_telegram=include_telegram,
        include_reddit=include_reddit,
        include_tiktok=include_tiktok,
        max_per_source=10,
        max_total=max_total,
    )

    results = []
    for post in posts:
        try:
            result = misinformation_graph.invoke(_graph_input(post))
            results.append({
                "post": post,
                "pipeline_result": result
            })
        except Exception as e:
            results.append({
                "post": post,
                "error": str(e)
            })

    return {
        "total_ingested": len(posts),
        "results": results
    }


# ─── Background bulk ingest (non-blocking) ───────────────────
pull_job = PullJob()

# Default batch size for a background pull. Lower it on a small host with
# PULL_MAX_TOTAL=5 (no code change) to shorten the wait and the memory peak.
PULL_MAX_TOTAL = int(os.getenv("PULL_MAX_TOTAL", "10"))

# Per-language pulls: work through each language's ranked posts until it has this
# many claims (the detector drops ordinary news, so more posts than this are
# analysed). 0 switches back to a fixed batch of PULL_MAX_TOTAL posts.
PULL_CLAIMS_PER_LANGUAGE = int(os.getenv("PULL_CLAIMS_PER_LANGUAGE", "5"))
# Hard limit on posts analysed for one language, so a language whose posts are
# nearly all dropped cannot run the pull (and the Groq quota) without end.
PULL_MAX_TRIES_PER_LANGUAGE = int(os.getenv("PULL_MAX_TRIES_PER_LANGUAGE", "10"))
# Posts in a row the model could not judge (rate limit / outage) before the pull gives up.
PULL_MAX_CONSECUTIVE_UNAVAILABLE = 3

# ── Which languages a pull covers ────────────────────────────
# Eleven languages are supported but one pull covers only a few, so its cost
# (time, Groq quota, memory) stays what it was with four. The claims a pull aims
# for are a fixed TOTAL split across the languages it covers, so a pull of one
# language gets more claims in that language rather than costing less or more.
#   "core"           the original four: Telugu, Hindi, English, Marathi (the default)
#   "auto"           the PULL_GROUP_SIZE languages covered longest ago (rotation)
#   "bn,ta" ...      exactly the languages named (at most PULL_MAX_LANGUAGES)
PULL_GROUP_SIZE = int(os.getenv("PULL_GROUP_SIZE", "4"))
PULL_MAX_LANGUAGES = int(os.getenv("PULL_MAX_LANGUAGES", "6"))
# Claims a pull aims for in total. 0 = PULL_CLAIMS_PER_LANGUAGE x the four core languages.
PULL_CLAIMS_TOTAL = int(os.getenv("PULL_CLAIMS_TOTAL", "0"))

# When each language was last pulled, in this process. The newest stored claim is the
# durable record of coverage; this covers a language that was pulled but yielded no
# claim, so "auto" moves on instead of retrying it forever. A restart forgets it,
# and then the stored claims alone decide.
_last_attempt: dict[str, float] = {}


def _language_coverage() -> dict:
    try:
        from graph.neo4j_client import claim_coverage_by_language
        return claim_coverage_by_language()
    except Exception as e:
        print(f"[pull] language coverage unavailable: {type(e).__name__}: {str(e)[:120]}")
        return {}


def _rotation_order(coverage: dict | None = None) -> list[str]:
    """Every pull language, the one covered longest ago (or never) first."""
    cov = _language_coverage() if coverage is None else coverage

    def key(lang: str):
        last = max(cov.get(lang, {}).get("last", 0.0), _last_attempt.get(lang, 0.0))
        return (last, PULL_ORDER.index(lang))

    return sorted(PULL_ORDER, key=key)


def _choose_pull_languages(spec: str = "") -> tuple[list[str], str]:
    """
    Turn a request's `languages` text into (language codes, mode).
    Raises ValueError with a sentence fit to show the person.
    """
    spec = (spec or "").strip().lower()
    if spec in ("", "core"):
        return list(CORE_LANGUAGES), "core"
    if spec == "auto":
        return _rotation_order()[: max(1, PULL_GROUP_SIZE)], "auto"

    chosen: list[str] = []
    for part in spec.split(","):
        code = part.strip()
        if not code:
            continue
        if code not in SUPPORTED:
            raise ValueError(
                f"'{code}' is not a language a pull can cover. Use one or more of "
                f"{', '.join(PULL_ORDER)}, or 'auto' or 'core'."
            )
        if code not in chosen:
            chosen.append(code)
    if not chosen:
        raise ValueError("No language was chosen for the pull.")
    if len(chosen) > PULL_MAX_LANGUAGES:
        raise ValueError(
            f"A pull covers at most {PULL_MAX_LANGUAGES} languages at a time; pick fewer, or use 'auto'."
        )
    chosen.sort(key=PULL_ORDER.index)
    return chosen, "custom"


def _claims_target_per_language(n_languages: int) -> int:
    """The claims-per-language target that keeps a pull's TOTAL constant. 0 = fixed batch."""
    if PULL_CLAIMS_PER_LANGUAGE <= 0:
        return 0
    total = PULL_CLAIMS_TOTAL or PULL_CLAIMS_PER_LANGUAGE * len(CORE_LANGUAGES)
    return max(1, -(-total // max(1, n_languages)))


def _database_ready() -> bool:
    """Fast check that Neo4j accepts connections (the pipeline needs it)."""
    try:
        from graph.neo4j_client import driver
        driver.verify_connectivity()
        return True
    except Exception as e:
        print(f"[pull] database check failed: {type(e).__name__}: {str(e)[:200]}")
        return False


def _analyse_post(job: PullJob, post: dict, label: str):
    """
    Run one post through the pipeline and log how the time was spent and, if the
    detector rejected it, why. Exceptions propagate to the caller unchanged.
    """
    before = groq_llm.stats_snapshot()
    started = time.perf_counter()
    result = misinformation_graph.invoke(_graph_input(post))
    if not isinstance(result, dict):
        result = {}
    elapsed = time.perf_counter() - started
    after = groq_llm.stats_snapshot()
    groq = {k: after[k] - before[k] for k in after}

    job.record_post(post.get("language", ""), post, result, elapsed, groq)
    status = result.get("detection_status", "?")
    other = elapsed - groq["call_s"] - groq["wait_s"] - groq["fallback_s"]
    print(
        f"[pull] {label} {status.upper():15s} total={elapsed:5.1f}s "
        f"groq={groq['call_s']:4.1f}s ({int(groq['calls'])} calls) "
        f"fallback={groq['fallback_s']:4.1f}s ({int(groq['fallback_calls'])} calls) "
        f"ratelimit_wait={groq['wait_s']:4.1f}s other={other:4.1f}s "
        f"nodes={result.get('timings', {})}"
        + (f" | DROPPED: {result.get('detection_drop_reason')}" if status == "dropped" else "")
        + f" | {(post.get('text') or '')[:70]!r}"
    )
    return result


def _run_pull(job: PullJob, sources: dict, max_total: int, per_language: int = 0,
              languages=None, mode: str = "core") -> None:
    """The work of one pull: check DB, fetch + rank posts, run each through the agents."""
    covering = {"languages": list(languages or CORE_LANGUAGES), "mode": mode}
    if not _seeding_idle.is_set():
        job.set(phase="waiting for the evidence store to finish loading", **covering)
        wait_for_seeding()
    job.set(phase="checking the database", **covering)
    if not _database_ready():
        raise PullError(
            "The graph database is unreachable. Check that the Neo4j instance is running."
        )

    if per_language > 0 and not max_total:
        _run_pull_by_language(job, sources, per_language, languages)
        return

    job.set(phase="fetching and ranking posts")
    posts = fetch_all_posts(max_per_source=10, max_total=max_total or PULL_MAX_TOTAL, **sources)

    job.set(phase="analysing posts", selected=len(posts))
    for n, post in enumerate(posts, 1):
        try:
            _analyse_post(job, post, f"{n}/{len(posts)}")
            job.bump("processed")
        except Exception as e:
            print(f"[pull] pipeline error: {type(e).__name__}: {e}")
            job.bump("failed")


def _run_pull_by_language(job: PullJob, sources: dict, per_language: int, languages=None) -> None:
    """
    Aim for `per_language` stored claims in each of `languages` (default: Telugu,
    Hindi, English, Marathi).

    Posts are analysed best-first within each language, one language after
    another in turn, so every language fills at the same pace and the page shows
    all of them early. A post the detector drops (ordinary news, a debunk) does
    not count, so the next one is tried, up to PULL_MAX_TRIES_PER_LANGUAGE. A
    language with too few usable posts simply ends with fewer claims; nothing is
    padded or invented.
    """
    wanted = list(languages or CORE_LANGUAGES)
    now = time.time()
    for lang in wanted:
        _last_attempt[lang] = now
    # A language with fewer usable posts is allowed more tries, so a one-language pull
    # (which aims for the whole total) is not cut short by the per-language cap.
    tries_cap = max(PULL_MAX_TRIES_PER_LANGUAGE, 3 * per_language)

    job.set(phase="fetching and ranking posts")
    pools = fetch_posts_by_language(max_per_source=10, languages=wanted, **sources)

    langs = [lang for lang in wanted if pools.get(lang)]
    stats = {lang: {"kept": 0, "target": per_language, "tried": 0} for lang in langs}
    next_index = {lang: 0 for lang in langs}
    job.set(
        phase="analysing posts",
        target=per_language * len(langs),
        selected=sum(min(len(pools[l]), tries_cap) for l in langs),
        by_language={k: dict(v) for k, v in stats.items()},
    )

    active = list(langs)
    unavailable = 0                         # consecutive posts the model could not judge
    while active:
        for lang in list(active):
            st = stats[lang]
            i = next_index[lang]
            if (
                st["kept"] >= per_language
                or i >= len(pools[lang])
                or st["tried"] >= tries_cap
            ):
                active.remove(lang)
                continue

            post = pools[lang][i]
            next_index[lang] = i + 1
            try:
                result = _analyse_post(job, post, f"{lang} #{st['tried'] + 1}")
            except DetectorUnavailable:
                # Not judged, so it does not count as a try and is not marked
                # seen: a later pull can offer it again. If the model keeps
                # refusing, stop instead of burning every post in the pool.
                job.bump("failed")
                unavailable += 1
                if unavailable >= PULL_MAX_CONSECUTIVE_UNAVAILABLE:
                    raise PullError(
                        "The AI service is rate-limited or unavailable right now. "
                        "Claims found so far are saved; try again in a few minutes."
                    )
                continue
            except Exception as e:
                print(f"[pull] pipeline error ({lang}): {type(e).__name__}: {e}")
                st["tried"] += 1
                mark_seen(post)
                job.bump("failed")
                job.set(by_language={k: dict(v) for k, v in stats.items()})
                continue

            unavailable = 0
            st["tried"] += 1
            mark_seen(post)                 # never offer this post to a later pull
            job.bump("processed")
            if (result or {}).get("detection_status") != "dropped":
                st["kept"] += 1
                job.bump("kept")
            job.set(by_language={k: dict(v) for k, v in stats.items()})


@app.get("/api/llm/status")
def llm_status(request: Request, response: Response):
    """Which language-model providers are in use: the primary (Groq), whether a
    fallback is configured, whether the primary is currently paused because its quota
    ran out, and running call totals. Contains no keys."""
    sec_svc.require_feature_access(
        request,
        response,
        ("dashboard", "pull_live", "submit_claim", "investigation"),
        require_edit=False,
        allow_anonymous=True,
    )
    return groq_llm.llm_status()


@app.get("/api/ingest/report")
def ingest_report(request: Request, response: Response):
    """
    Diagnostics for the current or most recent pull: average seconds per post and
    how that splits between Groq, rate-limit waiting and everything else, average
    seconds per pipeline step, and the latest rejected posts with the reason each
    was dropped.
    """
    sec_svc.require_feature_access(
        request,
        response,
        ("pull_live", "dashboard", "live_claims"),
        require_edit=False,
        allow_anonymous=True,
    )
    return pull_job.report()


@app.post("/api/ingest/bulk/background")
def ingest_bulk_background(
    request: Request,
    response: Response,
    include_news: bool = True,
    include_youtube: bool = True,
    include_rss: bool = True,
    include_twitter: bool = False,
    include_telegram: bool = False,
    include_reddit: bool = False,
    include_tiktok: bool = False,
    max_total: int = 0,
    per_language: int = -1,
    languages: str = "",
):
    """
    Start a live pull in the background and return immediately.

    `languages` says which languages to cover: "core" (the default: Telugu, Hindi,
    English, Marathi), "auto" (the languages covered longest ago, so repeated pulls
    rotate through all eleven), or a list such as "bn,ta". The pull aims for the same
    total number of claims whichever it is, split across the languages it covers.
    Pass `max_total` to run a fixed batch of that many posts instead, or
    `per_language` to change the per-language target.

    Poll GET /api/ingest/status for progress. Only one pull runs at a time; a
    second request while one is running returns that run's status instead of
    starting another (`started: false`).
    """
    sec_svc.require_feature_access(
        request, response, "pull_live", require_edit=True, allow_anonymous=True
    )
    sources = dict(
        include_news=include_news,
        include_youtube=include_youtube,
        include_rss=include_rss,
        include_twitter=include_twitter,
        include_telegram=include_telegram,
        include_reddit=include_reddit,
        include_tiktok=include_tiktok,
    )
    try:
        langs, mode = _choose_pull_languages(languages)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    target = _claims_target_per_language(len(langs)) if per_language < 0 else per_language
    started, snapshot = pull_job.start(
        lambda job: _run_pull(job, sources, max_total, target, langs, mode)
    )
    return {"started": started, "already_running": not started, "job": snapshot}


def _get_ingest_languages() -> dict:
    coverage = _language_coverage()
    return {
        "languages": [
            {"code": c, "name": PULL_LANGUAGE_LABELS.get(c, c),
             "core": c in CORE_LANGUAGES, "claims": coverage.get(c, {}).get("count", 0)}
            for c in PULL_ORDER
        ],
        "auto_next": _rotation_order(coverage)[: max(1, PULL_GROUP_SIZE)],
        "group_size": max(1, PULL_GROUP_SIZE),
        "max_languages": PULL_MAX_LANGUAGES,
    }


@app.get("/api/ingest/languages")
def ingest_languages(request: Request, response: Response):
    """
    The languages a pull can cover, how many claims each has stored, and which
    ones "auto" would cover next. Powers the language choice beside Pull Live.
    """
    sec_svc.require_feature_access(
        request,
        response,
        ("pull_live", "dashboard", "live_claims"),
        require_edit=False,
        allow_anonymous=True,
    )
    return _get_ingest_languages()


@app.get("/api/ingest/status")
def ingest_status(request: Request, response: Response):
    """Progress of the current or most recent background pull."""
    sec_svc.require_feature_access(
        request,
        response,
        ("pull_live", "dashboard", "live_claims"),
        require_edit=False,
        allow_anonymous=True,
    )
    return pull_job.snapshot()


# ─── Individual agent endpoints ──────────────────────────────
@app.post("/api/claims/detect")
def detect_misinformation(text: str, request: Request, response: Response):
    sec_svc.require_feature_access(
        request,
        response,
        ("submit_claim", "upload_verify", "investigation"),
        require_edit=True,
        allow_anonymous=True,
    )
    try:
        result = detect_claim(text)
    except DetectorUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))
    return {
        "claim": result.claim,
        "confidence": result.confidence,
        "is_misinformation": result.is_misinformation,
        "severity": result.severity,
        "status": result.status
    }


@app.post("/api/claims/trace")
def trace_claim_origin(
    request: Request,
    response: Response,
    claim: str,
    platform: str = "",
    url: str = "",
    author: str = "",
    published_at: str = "",
    source_name: str = "",
):
    sec_svc.require_feature_access(
        request,
        response,
        ("investigation", "submit_claim"),
        require_edit=True,
        allow_anonymous=True,
    )
    result = trace_origin(
        claim,
        platform=platform,
        url=url,
        author=author,
        published_at=published_at,
        source_name=source_name,
    )
    return {
        "source": result.source,
        "confidence": result.confidence,
        "status": result.status,
        "first_seen": result.first_seen,
        "outlet_count": result.outlet_count,
        "timeline": result.timeline,
        "summary": result.summary,
    }


@app.post("/api/claims/predict-spread")
def predict_claim_spread(
    request: Request,
    response: Response,
    claim: str,
    severity: int = 5,
    suspicion_score: float = 0.0,
    is_misinformation: bool = True,
    detection_confidence: float = 0.6,
    outlet_count: int = 1,
):
    sec_svc.require_feature_access(
        request,
        response,
        ("spread_intelligence", "submit_claim"),
        require_edit=True,
        allow_anonymous=True,
    )
    result = predict_spread(
        claim,
        severity=severity,
        suspicion_score=suspicion_score,
        is_misinformation=is_misinformation,
        detection_confidence=detection_confidence,
        outlet_count=outlet_count,
    )
    return {
        "risk_score": result.risk_score,
        "predicted_reach": result.predicted_reach,
        "status": result.status,
        "r0": result.r0,
        "current_reach_est": result.current_reach_est,
        "projected_6h_uncontained": result.projected_6h_uncontained,
        "projected_6h_contained": result.projected_6h_contained,
        "reduction_pct": result.reduction_pct,
        "velocity_outlets_per_day": result.velocity_outlets_per_day,
        "drivers": result.drivers,
    }


@app.post("/api/claims/draft")
def draft_claim_narrative(claim: str, request: Request, response: Response):
    sec_svc.require_feature_access(
        request,
        response,
        ("counter_narrative", "submit_claim"),
        require_edit=True,
        allow_anonymous=True,
    )
    result = draft_narrative(claim)
    return {
        "narrative": result.narrative,
        "confidence": result.confidence,
        "status": result.status
    }


# ─── Human review endpoints ───────────────────────────────────
@app.post("/api/claims/{claim_id}/review")
def review_claim(claim_id: str, approved: bool, request: Request, response: Response):
    actor = sec_svc.require_feature_access(
        request,
        response,
        ("human_review", "counter_narrative"),
        require_edit=True,
        allow_anonymous=True,
    )
    status = "approved" if approved else "rejected"
    save_review(claim_id, approved)
    create_audit_event(
        claim_id,
        "review_approved" if approved else "review_rejected",
        "Human reviewer approved the claim" if approved else "Human reviewer rejected the claim"
    )
    sec_svc.record_system_audit(
        actor=(actor or {}).get("email") or (actor or {}).get("name") or "reviewer",
        role=(actor or {}).get("role") or "anonymous",
        action="claim.review",
        target=claim_id,
        details=f"Reviewer marked claim as {status}",
        ip=sec_svc.client_ip_from_request(request),
    )
    return {
        "claim_id": claim_id,
        "approved": approved,
        "status": status
    }


@app.get("/api/claims/{claim_id}/review")
def get_claim_review(claim_id: str, request: Request, response: Response):
    sec_svc.require_feature_access(
        request,
        response,
        ("human_review", "counter_narrative", "live_claims", "dashboard"),
        require_edit=False,
        allow_anonymous=True,
    )
    review = get_review(claim_id)
    if review is None:
        return {
            "claim_id": claim_id,
            "status": "not_reviewed"
        }
    return {
        "claim_id": claim_id,
        "approved": review["approved"],
        "status": review["status"]
    }


@app.post("/api/translate")
def translate_payload(payload: dict):
    """
    Translate agent output for display.
    Body: {"target": "en" | "hi" | "mr" | "te" | ..., "fields": {"name": "text", ...}}
    """
    target = str(payload.get("target") or "en")
    if target not in LANGUAGE_NAMES:
        return {"target": "en", "fields": payload.get("fields") or {}, "translated": False}

    fields = payload.get("fields") or {}
    if not isinstance(fields, dict):
        return {"target": target, "fields": {}, "translated": False}

    return {
        "target": target,
        "fields": translate_fields(fields, target),
        "translated": True,
    }


@app.post("/api/translate/batch")
def translate_batch_payload(payload: dict):
    """
    Batch-translate an array of UI strings, claims, or non-English news snippets
    into the selected language (including translating non-English news into 'en').
    """
    target = str(payload.get("target") or "en")
    texts = payload.get("texts") or []
    if target not in LANGUAGE_NAMES or not isinstance(texts, list):
        return {"target": target, "translations": list(texts) if isinstance(texts, list) else []}

    safe_texts = [str(x)[:1500] if x is not None else "" for x in texts[:120]]
    return {
        "target": target,
        "translations": translate_batch(safe_texts, target),
    }


@app.get("/api/claims/{claim_id}/verify-chain")
def verify_chain(claim_id: str, request: Request, response: Response):
    """
    Recompute this claim's SHA-256 audit chain and report whether it is intact.

    Returns valid=false together with the sequence number of the first event
    whose stored hash no longer matches its contents, which is what makes the
    audit trail tamper-evident rather than merely present.
    """
    sec_svc.require_feature_access(
        request,
        response,
        ("investigation", "evidence_review", "human_review", "counter_narrative", "live_claims", "dashboard"),
        require_edit=False,
        allow_anonymous=True,
    )
    return verify_claim_chain(claim_id)


@app.post("/api/claims")
def create_claim(claim: str, request: Request, response: Response):
    sec_svc.require_feature_access(
        request, response, "submit_claim", require_edit=True, allow_anonymous=True
    )
    create_claim_node(claim)
    create_audit_event(claim, "claim_created", "Claim stored in the system")
    return {
        "claim": claim,
        "status": "stored"
    }


# ─── Full workflow ────────────────────────────────────────────
@app.post("/api/workflow/run")
def run_workflow(text: str, request: Request, response: Response):
    sec_svc.require_feature_access(
        request, response, "submit_claim", require_edit=True, allow_anonymous=True
    )
    wait_for_seeding()
    result = misinformation_graph.invoke({"text": text})
    return result