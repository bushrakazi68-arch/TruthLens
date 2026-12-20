# TruthLens requirement evidence map

Team code: HWA26-XXXX

This document maps each requirement (R1 to R5, non-functional requirements, and the four pipeline agent algorithms) to its source files, test files, and placeholders for screenshots and demo video timestamps. No team name, member names, or college name appear here for blind evaluation.

Replace `HWA26-XXXX`, `[Screenshot: ...]`, and `[Video: MM:SS]` before the 2:00 PM submission cutoff.

## Submission checklist

- GitHub repository link with tag `phase2-final` and full commit history (public)
- `HWA26-XXXX_code.zip` containing `.git`, excluding `node_modules`, `.venv`, `.env`, and API keys
- `README.md` with run steps, environment variables, test commands, and architecture
- `HWA26-XXXX_docs.pdf` covering R1 to R5 and NFRs with screenshots
- `HWA26-XXXX_demo.mp4` (4 to 6 minutes) showing each requirement working
- `EVIDENCE.md` (this file) mapping requirements to code, tests, screenshots, and timestamps

## Four-agent pipeline algorithms

### Agent 1: Claim detector

Algorithm: Rubric-anchored LLM structured classification, rule-based routing, and semantic deduplication.

- `backend/agents/claim_detector.py` (`detect_claim`, `DetectionResult`, `DetectorUnavailable`, `_list_from`): prompts the LLM against an explicit severity rubric so scores mean the same thing across runs. It parses `RATIONALE:` with the chosen rubric anchor, calibrated confidence, severity, manipulation techniques, and flagged keywords.
- Rule-based routing in `detect_claim` (around line 160) decides whether a claim is dropped as benign, routed to the full pipeline, or sent for human review based on confidence and severity thresholds.
- Semantic deduplication: `backend/storage/claim_index.py` and `backend/storage/embedder.py` match incoming claims against previously indexed claims before creating duplicate graph nodes.
- Tests: `backend/tests/eval_detector.py`, `backend/test_detector.py`, `backend/tests/test_unit.py`
- Screenshot: `[Screenshot: docs_claim_detector.png]`
- Video time: `[Video: 00:45]`

### Agent 2: Origin tracer

Algorithm: Graph provenance construction in Neo4j, chronological sorting, and LLM summarization.

- `backend/agents/origin_tracer.py` (`trace_origin`, `OriginResult`, `_outlet_identity`, `_record_sighting`, `_load_outlets`, `_when`, `_claim_exists`, `_summarize`): normalizes each outlet identity from platform, URL, author, and source name, writes sightings to Neo4j through `backend/graph/neo4j_client.py`, loads all recorded outlets, sorts sightings chronologically, and asks the LLM to write a short provenance summary.
- Frontend view: `src/pages/InvestigationPage.tsx` and `src/components/LiveInvestigationPanel.tsx` render the earliest sighting, outlet chain, and timestamps.
- Tests: `backend/tests/test_ingest_trace.py`, `backend/tests/test_memory.py`
- Screenshot: `[Screenshot: docs_origin_tracer.png]`
- Video time: `[Video: 01:30]`

### Agent 3: Spread predictor

Algorithm: Weighted linear risk scoring, geometric projection, and propagation graph modeling. This uses a transparent formula with no trained black-box ML model.

- `backend/agents/spread_predictor.py` (`predict_spread`, `SpreadResult`, `_graph_node_count`, `_parse_ts`, `_velocity`): computes velocity from the outlet timeline, calculates a 0 to 1 composite `risk_score`, estimates reproduction factor `r0` (`round(0.8 + risk * 3.6 + f_vel * 0.6, 2)`), and produces uncontained and contained 6-hour reach projections (`proj_unc`, `proj_con`).
- Propagation graph modeling: `server.ts` (`buildSpreadGraph`, `buildCommunities`) maps observed outlets from the real timeline and adds labeled projected susceptible clusters scaled by `risk_score`.
- Frontend view: `src/pages/SpreadIntelligencePage.tsx`
- Tests: `backend/tests/test_unit.py`, `src/lib/outletGeo.test.ts`
- Screenshot: `[Screenshot: docs_spread_predictor.png]`
- Video time: `[Video: 02:15]`

### Agent 4: Counter-narrative drafter

Algorithm: Hybrid RAG (live fetch plus vector similarity search) with strict citation gating via a `USED:` parser.

- `backend/agents/narrative_drafter.py` (`draft_narrative`, `NarrativeResult`, `_label`, `_parse_used`): merges live evidence with vector matches from ChromaDB (`backend/storage/vector_store.py`, `backend/storage/seed_evidence.py`). The prompt asks the model to start its output with `USED: 1,3` (or `USED: none`). `_parse_used` strips and parses that line so only sources the model explicitly cited pass into the saved rebuttal metadata.
- Frontend view: `src/pages/CounterNarrativePage.tsx`, `src/pages/EvidenceReviewPage.tsx`, `src/lib/counterNarrativeShare.ts`
- Tests: `backend/tests/test_evidence.py`, `backend/tests/test_freshness.py`, `src/lib/evidence.test.ts`
- Screenshot: `[Screenshot: docs_counter_narrative.png]`
- Video time: `[Video: 03:00]`

## Requirements mapping (R1 to R5)

| ID | Requirement | Implementation files | Test files | Screenshot | Video time |
| --- | --- | --- | --- | --- | --- |
| R1 | Multi-source ingestion and claim verification | `backend/ingestion/`, `backend/pull_job.py`, `backend/workflow/graph.py`, `backend/main.py`, `src/components/MediaUploadVerifier.tsx`, `src/pages/UploadVerifyPage.tsx` | `backend/tests/test_pull.py`, `backend/tests/test_pull_languages.py`, `backend/tests/test_media_extractor.py`, `src/lib/ingestLink.test.ts` | `[Screenshot: r1_ingestion.png]` | `[Video: 00:25]` |
| R2 | Four-agent pipeline (detect, trace, spread, draft) | `backend/agents/claim_detector.py`, `backend/agents/origin_tracer.py`, `backend/agents/spread_predictor.py`, `backend/agents/narrative_drafter.py`, `backend/workflow/graph.py` | `backend/tests/eval_detector.py`, `backend/tests/test_ingest_trace.py`, `backend/tests/test_evidence.py`, `backend/tests/test_unit.py` | `[Screenshot: r2_pipeline.png]` | `[Video: 01:00]` |
| R3 | Human review queue, voting, and role-based workflows | `backend/review_queue.py`, `backend/review_queue_routes.py`, `backend/auth.py`, `backend/auth_routes.py`, `src/pages/HumanReviewPage.tsx`, `src/pages/AdminPage.tsx`, `src/pages/ForbiddenPage.tsx`, `src/pages/RoleSelectionPage.tsx` | `backend/tests/test_review_queue.py`, `backend/tests/test_auth.py`, `backend/tests/test_security.py` | `[Screenshot: r3_review_rbac.png]` | `[Video: 03:40]` |
| R4 | Multilingual interface, Telegram alerts, and live Voice AI | `backend/language.py`, `backend/translate.py`, `backend/telegram_bot/`, `backend/voice/`, `server/voiceSession.ts`, `src/services/voice/VoiceSessionManager.ts`, `src/services/voice/languages.ts`, `src/components/voice/VoiceAssistantPage.tsx`, `src/components/voice/VoiceHistorySidebar.tsx`, `src/lib/alertCue.ts` | `backend/tests/test_multilingual.py`, `backend/tests/test_more_languages.py`, `backend/tests/test_telegram_bot.py`, `backend/tests/test_voice_analytics.py`, `src/lib/alertCue.test.ts`, `src/lib/pullLanguages.test.ts` | `[Screenshot: r4_voice_multilingual.png]` | `[Video: 04:20]` |
| R5 | Responsive layout, accessibility, onboarding, and build performance | `src/App.tsx`, `src/components/OnboardingTour.tsx`, `src/pages/ProfilePage.tsx`, `src/pages/HomePage.tsx`, `src/components/Navbar.tsx`, `public/robots.txt`, `index.html` | `npm run lint`, `npm run build`, Lighthouse audit (`[Screenshot: r5_lighthouse.png]`) | `[Screenshot: r5_onboarding_responsive.png]` | `[Video: 05:00]` |

## Non-functional requirements (NFR)

| Area | What the code does | Files | Tests | Screenshot | Video time |
| --- | --- | --- | --- | --- | --- |
| Authentication and RBAC | Role checks enforce analyst, reviewer, citizen, and admin access. Wrong roles return HTTP 403 and route to `ForbiddenPage.tsx`. Reviewers cannot vote or submit evidence on live unclaimed news. | `backend/security.py`, `backend/auth.py`, `backend/auth_routes.py`, `backend/review_queue_routes.py`, `src/pages/ForbiddenPage.tsx`, `src/lib/forbidden.ts` | `backend/tests/test_security.py`, `backend/tests/test_auth.py` | `[Screenshot: nfr_rbac_403.png]` | `[Video: 03:55]` |
| Password hashing, secrets, and redaction | Passwords use Argon2id hashing. API keys stay in `.env` and server-side handlers (`server/voiceSession.ts`). Sensitive fields are redacted from logs and responses. | `backend/auth.py`, `backend/security.py`, `server/voiceSession.ts`, `.env.example`, `backend/.env.example` | `backend/tests/test_security.py` | `[Screenshot: nfr_security.png]` | `[Video: 04:05]` |
| Rate limiting and fault handling | Main API endpoints return HTTP 429 when rate limits are exceeded. Global handlers return safe error payloads instead of crashing. LLM fallback tests cover provider outages. | `backend/security.py`, `backend/main.py`, `server.ts`, `server/voiceSession.ts`, `backend/llm.py` | `backend/tests/test_security.py`, `backend/tests/test_fallback.py`, `backend/tests/test_diagnostics.py` | `[Screenshot: nfr_rate_limit.png]` | `[Video: 04:10]` |
| Audit trail | Critical actions write to Neo4j `:SystemAuditLog` with user, timestamp, and action, viewable in `AdminPage.tsx`. Claim audit chains are recorded alongside backend logs. | `backend/security.py`, `backend/graph/neo4j_client.py`, `src/pages/AdminPage.tsx` | `backend/tests/test_security.py`, `backend/tests/test_memory.py` | `[Screenshot: nfr_audit_log.png]` | `[Video: 04:15]` |
| Caching and live streaming | Express BFF uses singleflight coalescing, 5-second read caching with strong ETags and gzip, and SSE streaming for live investigation updates. | `server.ts`, `src/services/liveInvestigation.ts`, `backend/live_investigation/` | `backend/tests/test_live.py`, `backend/tests/test_live_investigation.py` | `[Screenshot: nfr_live_stream.png]` | `[Video: 05:15]` |

## Additional verification notes

- Voice AI sidebar (`src/components/voice/VoiceHistorySidebar.tsx`) stores chat history locally under `truthlens_voice_chats_v1` with New Chat, Pinned and Recent lists, share link export (`.txt` fallback), delete, and hide/show toggle.
- Voice AI language switching (`src/services/voice/languages.ts`, `src/services/voice/VoiceSessionManager.ts`, `server/voiceSession.ts`) recognizes spoken and typed language commands (including Telugu, Hindi, Marathi, Tamil, and typos such as `telgu`) and instructs Gemini Live to reply in both audio and native script.
- Frontend session persistence tests live in `src/lib/pagePersistence.test.ts` and filter/sighting tests live in `src/lib/claimFilters.test.ts` and `src/lib/sightings.test.ts`.

## How to run checks

Frontend type-check and production build:

```bash
npm run lint
npm run build
```

Backend unit and security tests:

```bash
pytest backend/tests/test_security.py backend/tests/test_auth.py backend/tests/test_review_queue.py
```

Claim detector evaluation script:

```bash
python backend/tests/eval_detector.py
```
