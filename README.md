# TruthLens

**Multilingual, multi-agent platform for detecting, tracing, forecasting, and countering online misinformation.**

TruthLens compresses the fact-checking cycle — **Detect → Trace → Predict → Counter → Review** — into a single auditable pipeline. Every output is grounded in stored graph edges, arithmetic risk weights, or retrieved fact-check snippets, with high-severity claims held for human sign-off.

---

## Key Capabilities

- **4-Agent LangGraph Pipeline** (`backend/workflow/graph.py`) with conditional routing and early drop for routine news.
- **Semantic Claim Resolution** (`backend/storage/claim_index.py`) using `all-MiniLM-L6-v2` embeddings in ChromaDB to collapse paraphrased reports onto one Neo4j `:Claim` node.
- **Hybrid RAG Evidence & Refusal** (`backend/ingestion/evidence_fetcher.py`, `backend/agents/narrative_drafter.py`) combining live vetted fact-checker feeds with vector similarity search; returns `no_evidence` instead of inventing citations.
- **Live Investigation Engine** (`backend/live_investigation/`) with Server-Sent Events (SSE), automatic polling fallback, breaking-news timeline updates, source verification buckets, and Story AI chat.
- **Media, Audio, Video & Document Verification** (`backend/ingestion/media_extractor.py`, `src/components/MediaUploadVerifier.tsx`) supporting images, videos, audio clips, PDF, DOCX, CSV, TXT, and pasted links with AI-generation indicators and A4 PDF report exports.
- **Human Review & Unclaimed News Voting Desk** (`backend/review_queue_routes.py`, `src/pages/HumanReviewPage.tsx`) allowing verified journalists to vote, submit evidence on live unclaimed topics, and pass finalized reports to the Admin panel.
- **Tamper-Evident SHA-256 Audit Chain** (`backend/graph/neo4j_client.py`) linking every `:AuditEvent` per claim, verifiable live via `GET /api/claims/{id}/verify-chain` with out-of-band chain tip logging.
- **Authentication, Dynamic RBAC & 403 Protection** (`backend/auth.py`, `backend/security.py`, `src/pages/ForbiddenPage.tsx`):
  - Argon2id password hashing and AES-256-GCM encrypted user profiles in Neo4j.
  - Local email/password auth + Google OAuth 2.0 + post-sign-in role selection (`General Citizen`, `Professional Journalist`, or custom admin-created roles).
  - Per-feature `view` / `view_edit` permissions enforced on backend APIs and proxied through Express (`server.ts`).
  - Unauthorized routes, view-only mutations, and HTTP `403` API responses redirect to a dedicated `#/forbidden` page explaining the role restriction and log `access.denied` events to `SystemAuditLog`.
- **Non-Reading Alert System** (`src/lib/alertCue.ts`, `src/components/Navbar.tsx`, `src/pages/ProfilePage.tsx`):
  - Consistent severity icons, colour stripes, and pulsing escalation badges across claims, review desk, live panel, counter-narrative, and upload verdict cards.
  - Web Audio buzzer/chime patterns (`critical` triple pulse, `high` double beep, `official` chime, `low/medium` ping).
  - Spoken voice cues via `speechSynthesis` supporting **English (`en`)**, **Hindi (`hi`)**, **Telugu (`te`)**, **All 3 sequentially (`EN → HI → TE`)**, and **Auto**.
  - Header quick mute/enable toggle + buzzer voice language selector + Profile preferences card with test buttons.
  - Role-gated defaults (ON for journalists/fact-checkers, OFF for general citizens), initial-load seeding, deduplication, and configurable cooldown.
- **Interactive Telegram Bot (`@TruthLBot`)** (`backend/telegram_bot/`) with full portal parity (dashboard, filters, origin/spread/evidence tabs, live investigation chat, media verification, counter-narrative variants, A4 PDF reports, unclaimed news voting) plus urgent vs silent severity notifications.
- **Gemini Live Voice AI Assistant** (`server/voiceSession.ts`, `backend/voice/`) offering real-time multilingual analytics Q&A with chat history and read-only tool execution.
- **11-Language Ingestion & UI** (`backend/language.py`, `src/i18n/translations.ts`): English, Hindi, Marathi, Telugu, Bengali, Tamil, Kannada, Malayalam, Gujarati, Punjabi, and Urdu.
- **First-Run Onboarding Tour** (`src/components/OnboardingTour.tsx`) with role-aware walkthrough steps and replay from Profile.

---

## Architecture

```text
NewsAPI / YouTube / RSS / Manual Text, Links & Media Uploads
                         │
                         ▼
         Ingestion & Extraction Layer
  (normalise · script tag · freshness filter · heuristic rank)
                         │
                         ▼
          LangGraph Multi-Agent Pipeline
  Claim Detector ─(drop benign)─▶ END
                 └─▶ Origin Tracer ─▶ Spread Predictor ─▶ Live Evidence ─▶ Narrative Drafter ─▶ [HITL Gate]
                         │
         ┌───────────────┴───────────────┐
         ▼                               ▼
       Neo4j                          ChromaDB
 (claims, sources, users,       (fact-check corpus +
  roles, reviews, audit chain)   canonical claim index)
         │
         ▼
FastAPI (:8000) ◀── Express / Vite BFF (:3000) ◀── React 19 UI
       │
       └── Telegram Bot (@TruthLBot — polling or webhook)
```

### The Four Core Agents

| # | Agent | Algorithm & Implementation |
|---|-------|----------------------------|
| 1 | **Claim Detector** (`backend/agents/claim_detector.py`) | Rubric-anchored LLM classification (`MISINFORMATION`, `CONFIDENCE 0–1`, `SEVERITY 1–10`, rationale, harm, techniques, verbatim keywords, category). Rule-based routing holds `severity >= 9` and `confidence >= 0.6` for review, drops benign/low-stakes items, and merges paraphrases via ChromaDB squared-L2 distance (`CLAIM_DEDUP_MAX_DISTANCE = 0.70`). |
| 2 | **Origin Tracer** (`backend/agents/origin_tracer.py`) | Neo4j provenance graph `(:Claim)-[:REPORTED_BY]->(:Source)` with optional web sighting search. Sorts timestamps chronologically in UTC ISO-8601, computes heuristic confidence from timestamp presence and outlet count, and summarizes multi-outlet chains via LLM. |
| 3 | **Spread Predictor** (`backend/agents/spread_predictor.py`) | Transparent weighted linear risk score (`0.30` severity, `0.20` suspicion, `0.20` velocity, `0.15` outlet count, `0.15` detector confidence), geometric `R0` (`0.8–5.0`) and 6h uncontained/contained reach projection, and propagation graph count (PyTorch Geometric when installed; identical plain arithmetic fallback otherwise). |
| 4 | **Narrative Drafter** (`backend/agents/narrative_drafter.py`) | Hybrid RAG combining live vetted fact-checker results and top-3 stored ChromaDB matches. Requires explicit `USED:` index citations from the LLM; returns `no_evidence` rather than fabricating support. |

Shared LLM layer (`backend/llm.py`) uses **Groq** (`openai/gpt-oss-20b`, `reasoning_effort="low"`) with automatic fallback to **Gemini** (`gemini-flash-lite-latest`) when rate-limit waits exceed `LLM_FALLBACK_AFTER_WAIT_S`.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Orchestration | LangGraph |
| LLM & Voice | Groq (`openai/gpt-oss-20b`), Gemini Flash Lite, Gemini Live Audio |
| Embeddings & Vector DB | Sentence-Transformers (`all-MiniLM-L6-v2`), ChromaDB |
| Graph DB & Auth | Neo4j Aura, Argon2id, AES-256-GCM, HS256 JWT, Google OAuth 2.0 |
| Spread Graph | PyTorch Geometric (optional) / pure Python fallback |
| Backend | FastAPI, Uvicorn, Pydantic |
| BFF & Frontend | Express, React 19, TypeScript, Vite 6, Tailwind CSS v4 |
| Bot Integration | Telegram Bot API (polling or webhook), ReportLab PDF export |

---

## Quick Start

### Prerequisites
- Python 3.10+
- Node.js 18+
- Neo4j Aura instance
- API keys: Groq (required), Gemini (optional fallback / Voice AI / media extraction), NewsAPI, YouTube Data API v3

### 1. Configure Environment
```bash
cp .env.example .env
cp backend/.env.example backend/.env
```
Fill in your credentials in both files. Both `.env` files are gitignored and must never be committed.

### 2. Install Dependencies
```bash
# Backend (lightweight build without PyTorch)
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-base.txt
# (Or install requirements.txt for the full PyTorch Geometric build)

# Frontend
cd ..
npm install
```

### 3. Seed Evidence Store (optional; auto-seeds if empty)
```bash
cd backend
.\.venv\Scripts\python.exe -m storage.seed_evidence
```

### 4. Run Both Servers
Terminal 1 — FastAPI backend:
```bash
cd backend
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```
Terminal 2 — Express BFF + Vite frontend:
```bash
npm run dev
```
Open **http://localhost:3000** (API docs at **http://127.0.0.1:8000/docs**).

---

## Environment Variables

### Frontend / BFF (`.env`)
| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | — | Gemini Live Voice AI session tokens |
| `GEMINI_LIVE_MODEL` | `gemini-2.5-flash-native-audio-preview-12-2025` | Voice AI model override |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | Google OAuth 2.0 sign-in |
| `GOOGLE_REDIRECT_URI` | Auto from request origin | Optional custom OAuth callback URL |
| `VITE_ALERT_SOUND_DEFAULT` | `auto` | `auto` (ON for journalists), `on`, or `off` |
| `VITE_ALERT_VOICE_DEFAULT` | `auto` | Same as above for spoken cues |
| `VITE_ALERT_MIN_SEVERITY` | `high` | `critical`, `high`, or `all` |
| `VITE_ALERT_COOLDOWN_MS` | `4500` | Minimum ms between audio alerts |
| `VITE_ALERT_VOICE_LANG` | `auto` | `auto`, `en`, `hi`, `te`, or `all` |

### Backend (`backend/.env`)
| Variable | Default | Purpose |
|---|---|---|
| `GROQ_API_KEY` / `GROQ_MODEL` | `openai/gpt-oss-20b` | Primary inference provider |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | `gemini-flash-lite-latest` | Fallback inference & media extraction |
| `LLM_FALLBACK_AFTER_WAIT_S` | `15` | Switch to Gemini when Groq wait exceeds threshold |
| `NEO4J_URI` / `NEO4J_USERNAME` / `NEO4J_PASSWORD` | — | Neo4j Aura connection |
| `NEWS_API_KEY` / `YOUTUBE_API_KEY` | — | Live news and YouTube ingestion |
| `GOOGLE_FACT_CHECK_API_KEY` | — | Optional Google Fact Check Tools API |
| `REVIEW_SEVERITY_THRESHOLD` | `9` | Minimum severity for HITL escalation |
| `CLAIM_DEDUP_MAX_DISTANCE` | `0.70` | Squared-L2 merge cutoff in ChromaDB |
| `PULL_CLAIMS_PER_LANGUAGE` | `5` | Target stored claims per language on Pull Live |
| `MAX_POST_AGE_DAYS` | `7` | Freshness window for live feeds |
| `LEAN_EMBEDDER` | `1` | Shared low-memory embedder session |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_BOT_ENABLED` | — / `1` | Enable Telegram bot (keep `0` on duplicate pollers) |
| `TELEGRAM_ALERT_SOUND_ENABLED` | `1` | Loud alerts for urgent misinformation, silent otherwise |
| `TELEGRAM_ALERT_URGENT_SEVERITY` | `6` | Severity threshold for high-severity alert sound |
| `TELEGRAM_ALERT_CRITICAL_SEVERITY` | `8` | Severity threshold for urgent critical alert banner |

---

## Core API Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Backend liveness check |
| `POST` | `/api/ingest` | Ingest a text post and/or URL through the 4-agent pipeline |
| `POST` | `/api/ingest/media` | Extract & verify image, video, audio, PDF, DOCX, CSV, or link |
| `POST` | `/api/ingest/bulk` / `/background` | Run live multi-language ingestion |
| `GET` | `/api/ingest/status` / `/report` / `/languages` | Pull progress, latency/drop report, and coverage |
| `GET` / `POST` | `/api/claims` | List or store claims |
| `POST` | `/api/claims/detect`, `/trace`, `/predict-spread`, `/draft` | Run individual agents in isolation |
| `GET` / `POST` | `/api/claims/{id}/review` | Read or save human review decision |
| `POST` | `/api/claims/{id}/publish` | Record release decision in Neo4j (simulated) |
| `GET` | `/api/claims/{id}/verify-chain` | Recompute and verify SHA-256 audit chain |
| `GET` / `POST` | `/api/evidence` | List or add fact-check evidence snippets |
| `POST` | `/api/claims/{id}/evidence/refresh` / `/api/evidence/refresh` | Fetch live evidence and redraft |
| `GET` / `POST` | `/api/live-investigation/*` | Start, monitor, chat, brief, and stream (SSE) live cases |
| `GET` / `POST` | `/api/review-queue/*` | Unclaimed news listing, voting, and journalist evidence |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/auth/*` & `/api/admin/*` | Auth, Google OAuth, roles, permissions, audit logs |
| `GET` / `POST` | `/api/voice/*` | Voice analytics tools and overview endpoints |
| `GET` / `POST` | `/api/telegram/status` & `/webhook` | Telegram bot status and webhook receiver |

All authenticated endpoints enforce `require_feature_access` and return HTTP `403` when a user's active role lacks permission.

---

## Testing

```bash
# Backend tests
cd backend
.\.venv\Scripts\python.exe -m unittest tests.test_security tests.test_auth tests.test_evidence tests.test_pull tests.test_live_investigation tests.test_voice_analytics tests.test_telegram_bot -v
cd ..
$env:PYTHONPATH = "backend"
backend\.venv\Scripts\python.exe -m unittest backend.tests.test_review_queue -v

# Frontend checks & tests
npm run lint
npm run test:ingest
npm run test:filters
npm run test:evidence
npm run test:pull
npm run test:sightings
npx tsx --test src/lib/alertCue.test.ts
npm run build
```

---

## Project Layout

```text
backend/
  agents/              Claim Detector, Origin Tracer, Spread Predictor, Narrative Drafter
  graph/               Neo4j client, Cypher helpers, SHA-256 audit hash chain
  ingestion/           RSS, NewsAPI, YouTube, media extractor, live evidence & sightings
  live_investigation/  Real-time SSE breaking-news engine & Story AI chat
  storage/             ChromaDB evidence store, claim index, embedder, seed script
  telegram_bot/        Full-parity Telegram bot (@TruthLBot) & PDF dossier generator
  voice/               Voice analytics adapter and tool registry
  workflow/            LangGraph state machine orchestration
  auth.py              Argon2id + AES-256-GCM Neo4j auth, JWTs, OAuth, dynamic roles
  security.py          RBAC enforcement, rate limiter, secret redaction, audit logs
  review_queue_routes.py  Unclaimed news voting & admin report publishing
  main.py              FastAPI entrypoint
src/
  pages/               Admin, Auth, CounterNarrative, Dashboard, EvidenceReview, Forbidden,
                       Home, HumanReview, Investigation, LiveClaims, Profile, RoleSelection,
                       SpreadIntelligence, UploadVerify
  components/          Navbar, LiveInvestigationPanel, MediaUploadVerifier, OnboardingTour,
                       voice assistant, charts, shared UI
  lib/                 alertCue, forbidden, claimFilters, evidence, ingestLink, ui, persistence
  i18n/                11-language UI translations
server.ts              Express BFF proxy & Vite dev middleware
```

---

## Limitations

- **Spread scores are explainable heuristics**, not predictions trained on labeled viral-cascade datasets.
- **Provenance reflects ingested sightings**, not guaranteed global patient zero.
- **Publishing is simulated** — no external platform or government endpoint is called automatically.
- **Optional social connectors** (X/Twitter, Reddit, Telegram MTProto, TikTok, WhatsApp) are implemented but inactive without credentials.
- **Audit events prior to hash-chaining** are honestly labeled `not_chained`.
