# TruthLens

**A multi-agent AI system for detecting, tracing and countering online misinformation.**

Misinformation travels faster than the manual fact-checking processes built to correct it. By the
time a professional correction is published, the false claim has usually already reached its
audience. TruthLens compresses the whole response cycle — **detect → trace → predict → counter** —
into a single automated pipeline, and holds high-severity cases for a human before anything is
published.

The project's central engineering claim is not that a language model can label a claim as false.
It is that a generative system can be *constrained to stay honest* in a domain where confident
invention is the primary risk.

---

## The four agents

The pipeline is a [LangGraph](https://langchain-ai.github.io/langgraph/) state machine with
conditional routing. A shared typed state object is enriched at each stage, and low-value signals
terminate early so they never consume downstream work.

| # | Agent | What it does |
|---|-------|--------------|
| 1 | **Claim Detector** | Extracts the core assertion and scores it under an anchored severity rubric (1–10), returning confidence, harm, persuasion techniques and the verbatim phrases behind the judgement. |
| 2 | **Origin Tracer** | Records each sighting in a Neo4j provenance graph, reads back the ordered outlet timeline, and narrates it. *The facts come from the graph; only the prose comes from the model.* |
| 3 | **Spread Predictor** | Computes a risk score from five weighted features and reports **each driver's numeric contribution** — e.g. `Detector severity: 7/10 -> +0.210 of 0.396 risk (53%)`. |
| 4 | **Narrative Drafter** | Retrieves evidence from a fact-check corpus and writes a correction grounded strictly in it — returning `no_evidence` rather than fabricating support. |

Between agents 1 and 2 sits **semantic claim resolution**: paraphrases of the same assertion are
collapsed onto one canonical claim. Without it, each claim carries a single source, the Origin
Tracer has no chain to follow and the Spread Predictor sees zero velocity.

---

## Design decisions worth knowing

**Grounded, not generative-by-default.** No agent may assert a fact it cannot derive from a
recorded source. Provenance comes from graph queries, risk from arithmetic over observed features,
corrections from retrieved documents whose IDs are stored alongside the output.

**The drafter is allowed to refuse.** If no document passes the relevance threshold, the agent
returns `no_evidence` and generates nothing. A fabricated citation would be new misinformation
delivered with apparent authority — silence is the better failure.

**Tamper-evident audit trail.** Every consequential action writes an `:AuditEvent` carrying the
SHA-256 of its own contents plus the hash of the previous event on that claim. Editing any stored
event invalidates every event after it. `GET /api/claims/{id}/verify-chain` recomputes the chain
and names the first broken event; the UI shows a live integrity badge. Chain tips are mirrored to
`backend/audit_chain_tips.log`, deliberately **outside** the database, since chaining alone only
forces an attacker to rewrite the tail.

**Human judgement where it counts.** Automation handles detection, tracing, scoring and drafting.
Claims at severity ≥ 9 with confidence ≥ 0.6 are held at a review gate. Publishing stays with a
person.

**A self-maintaining evidence base.** The corpus is seeded from the live feeds of established
fact-checking organisations rather than frozen at download time.

---

## Architecture

```
NewsAPI / YouTube / RSS
         |
         v
  Ingestion layer  ---- normalise . dedup . heuristic suspicion ranking
         |
         v
  LangGraph orchestration
    detect --> trace --> spread --> narrative --> [review gate]
         |
         v
  Persistence:  Neo4j     (claims, sources, reviews, audit chain)
                ChromaDB  (evidence corpus + canonical claim index)
         |
         v
  FastAPI :8000  -->  Express/Vite BFF :3000  -->  React client
```

### Stack

| Layer | Technology |
|---|---|
| Orchestration | LangGraph |
| LLM inference | Groq — `openai/gpt-oss-20b` |
| Embeddings | Sentence-Transformers `all-MiniLM-L6-v2` (squared-L2) |
| Vector store | ChromaDB — `misinformation_knowledge`, `claim_index` |
| Graph store | Neo4j Aura — `:Claim`, `:Source`, `:Review`, `:AuditEvent` |
| Spread graph | PyTorch Geometric (optional; plain-Python fallback in the lightweight build, see below) |
| API | FastAPI + Uvicorn |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4, Framer Motion |

---

## Getting started

### Prerequisites

- Python 3.10+
- Node.js 18+
- A [Neo4j Aura](https://console.neo4j.io) instance (the free tier is sufficient)
- API keys: [Groq](https://console.groq.com), [NewsAPI](https://newsapi.org),
  [YouTube Data API v3](https://console.cloud.google.com)

### 1. Configure credentials

```bash
cp backend/.env.example backend/.env
```

Fill in `GROQ_API_KEY`, `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD`, `NEWS_API_KEY` and
`YOUTUBE_API_KEY`. `backend/.env` is gitignored and must never be committed.

### 2. Install

```bash
pip install -r backend/requirements.txt
```

```bash
npm install
```

### 3. Seed the evidence corpus

```bash
cd backend && python -m storage.seed_evidence
```

This harvests published fact-checks from Snopes, PolitiFact, FactCheck.org, Full Fact and the WHO,
then adds topic-matched articles for each monitored subject area.

### 4. Run

Backend:

```bash
cd backend && python -m uvicorn main:app --reload --port 8000
```

Frontend, in a second terminal:

```bash
npm run dev
```

Open http://127.0.0.1:3000 — start the backend first. The client has **no mock fallback** and will
show an explicit offline banner rather than render invented figures.

### 5. Ingest

Click **PULL LIVE** in the app to fetch fresh posts and run them through the full pipeline, or:

```bash
curl -X POST "http://127.0.0.1:8000/api/ingest/bulk?max_total=10"
```

---

## Languages

Posts are ingested in **English, Hindi, Marathi and Telugu**. The RSS layer reads about 30 feeds,
including Telugu outlets (BBC Telugu, Sakshi, TV9 Telugu, NTV Telugu, 10TV, Namasthe Telangana,
Oneindia Telugu) and Telugu fact-checkers (Newsmeter, Factly, Vishvas News).

- **Tagging.** Each post is tagged `en` / `hi` / `mr` / `te` by Unicode script (`backend/language.py`).
  Script cannot separate Hindi from Marathi, so the Marathi feeds carry a hint.
- **Live Claims search and filters.** Search matches the English claim, the original post (Hindi, Marathi,
  Telugu or English), source, claim id, domain and flagged keywords; every word typed must match. Four dropdown
  filters combine freely (Language, Domain, Severity, Status) and each option shows how many claims it would
  give with the others applied. Sort by recently updated, oldest, severity or confidence. The rules are in
  `src/lib/claimFilters.ts`; run `npm run test:filters` for their tests.
- **Live evidence.** Counter-narratives are no longer limited to a corpus indexed in advance. While a claim is
  analysed, an `evidence` step (`backend/ingestion/evidence_fetcher.py`) looks for fresh material about *that*
  claim in the claim's own language, from **vetted sources only**: fact-checker RSS feeds (Hindi, Marathi,
  Telugu, English) and, if you add a key, Google Fact Check. Ordinary news and social posts feed the *claims*
  side and are never evidence: repetition is not proof, and a correction must not be able to cite
  misinformation. Candidates are matched to the claim by rarity-weighted shared words (works across
  scripts), then the Narrative Drafter reads them next to the closest stored documents, **ignores any that are
  about a different claim, and reports which it relied on**. Only those are saved to the vector database, so the
  store does not fill with noise. The Evidence page shows each document's publisher, source link, language,
  date and the claims it rebuts, and lets you filter by source (Live / Added by you / Curated) and language.
  *Fetch live evidence for claims without a counter-narrative* (and *Find live evidence & redraft* on a single
  claim) back-fills claims analysed before this existed. Injecting your own evidence still works, now with an
  optional source link and subject. Tests: `python -m unittest tests.test_evidence`, `npm run test:evidence`.
- **Five claims per language.** *Pull live* aims for 5 stored claims in each of Telugu, Hindi,
  English and Marathi (20 in total). Posts are analysed best-first within each language, taking the
  languages in turn so all four fill together. The detector drops ordinary news and debunks, so a
  dropped post does not count and the next one is tried, up to `PULL_MAX_TRIES_PER_LANGUAGE`. A
  language with too few usable posts ends with fewer claims: nothing is padded. Ranking alone never
  picked a regional post (English items about "conspiracy" outscore every regional headline), which
  is why the pull works per language.
- **Ranking.** The pre-LLM suspicion ranking has Telugu, Hindi and Marathi vocabulary. Posts from
  fact-checking outlets are tried first within their language: on a live run they produced about half
  the stored claims from a small share of the candidates. That bonus changes the order only; the
  suspicion score (an input to the spread predictor) is untouched. NewsAPI does not support Hindi,
  Marathi or Telugu, so those come from RSS.
- **Pull diagnostics.** `GET /api/ingest/report` shows, for the latest pull, the average seconds per post
  split into Groq, rate-limit waiting and everything else (Neo4j, vector search, CPU), the average per
  pipeline step, a count of drop reasons, and the latest rejected posts with the reason for each. The same
  numbers are in `/api/ingest/status` (`timing`, `drop_reasons`) and, one line per post, in the server log.
- **Live means recent.** YouTube used to return its most relevant matches of all time (median 579 days old,
  some ten years); it is now sorted newest-first within `MAX_POST_AGE_DAYS`. Some RSS feeds keep very old
  entries too, so all sources are age-checked and the log says what was dropped (`[fresh] dropped ...`).
  NewsAPI's free plan delays articles by about a day, so its items are one to three days old at best.
- **Fallback model.** With `GEMINI_API_KEY` set, a Groq daily-limit wait switches calls to Gemini at once and
  skips Groq until its wait is over, so a pull keeps going instead of stopping. Check both providers with
  `python check_llm.py` (keys are never printed); `GET /api/llm/status` shows whether the fallback is configured
  and whether Groq is currently paused. The pull report counts fallback calls and time.
- **Dropped posts are not stored.** A post the detector rejects costs no database round trips: no claim node and no
  audit chain (the audit write used to take several queries for a claim that was never saved). Its reason is kept in
  the pull report (`/api/ingest/report`) and the server log.
- **Rate limits are not verdicts.** If Groq returns nothing (rate limit or outage) the post is neither
  counted as dropped nor remembered, so a later pull can retry it; after 3 such posts in a row the pull
  stops with "AI service rate-limited" instead of using up the candidate pool.
- **Posts are remembered only when analysed**, so posts not reached in one pull are offered again in
  the next instead of being used up.
- **One English claim.** The Claim Detector answers in English whatever the post's language, so a
  Telugu and an English report of the same assertion resolve onto one claim, and retrieval runs
  against the English evidence corpus. The original post is stored and shown beside the claim.
- **Interface and output.** The UI has English, Hindi, Marathi and Telugu buttons; agent output is
  translated on request through `POST /api/translate` and labelled as machine translation.

Feeds are fetched in parallel with a 12-second timeout each, and a failing feed is skipped.

## Lightweight deployment build

The spread predictor assembles each claim's propagation graph with PyTorch Geometric **when it is
installed**, and with plain arithmetic when it is not. Only the node count is ever read from the
graph, so both paths return identical results (a test checks this across 144 input combinations),
and `agents/spread_predictor.GRAPH_BACKEND` reports which one is active.

PyTorch adds roughly 225 MB of resident memory (measured: 468 MB with it, 244 MB without), which a
512 MB free-tier instance cannot hold. The Docker image therefore installs `requirements-base.txt`
(no PyTorch) by default, and the hosted demo runs the lightweight path. Locally, and on any host with
about 1 GB or more, install `requirements.txt` for the full build, or build the image with
`docker build --build-arg WITH_TORCH=1 .`.

## Configuration

Thresholds are environment variables so they can be retuned without touching code. The values below
were set empirically, not assumed.

| Variable | Default | Governs |
|---|---|---|
| `RAG_MAX_DISTANCE` | `1.2` | Maximum distance at which retrieved evidence is accepted as relevant |
| `CLAIM_DEDUP_MAX_DISTANCE` | `0.70` | Maximum distance at which two claims are treated as the same assertion |
| `REVIEW_SEVERITY_THRESHOLD` | `9` | Minimum severity for escalation to human review |
| `GEMINI_API_KEY` | _(unset)_ | Optional **fallback provider**. When Groq's daily quota runs out (it answers "try again in 2m45s" or longer), Gemini answers instead and Groq is skipped until its quota is back. Free key: https://aistudio.google.com/apikey. Unset = Groq only |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` | Which Gemini model the fallback uses. `python check_llm.py --models` lists what your key can call |
| `LLM_FALLBACK_AFTER_WAIT_S` | `15` | A Groq wait longer than this many seconds switches to the fallback; shorter per-minute waits are slept through |
| `GROQ_REASONING_EFFORT` | `low` | How long the gpt-oss model thinks before answering (`low`, `medium`, `high`). Thinking counts as output tokens: at `medium`, 67-90% of a detector answer was hidden reasoning. Any other value sends no setting; ignored for other models |
| `LIVE_EVIDENCE` | `1` | `0` turns live evidence off (the drafter then uses only the stored documents) |
| `EVIDENCE_PER_CLAIM` | `3` | Live evidence documents offered to the drafter per claim |
| `GOOGLE_FACT_CHECK_API_KEY` | _(unset)_ | Optional. Adds Google's fact-check search (all four languages). Needs a key from a Google Cloud project with the **Fact Check Tools API** enabled; the YouTube or Gemini key will not work |
| `EVIDENCE_MIN_COVERAGE_FACT_CHECK` | `0.35` | How much of a claim's wording a fact-check must cover to be offered to the drafter. Lower = more candidates, more noise |
| `SIGHTING_SEARCH` | `1` | Manually injected claims are searched for online (news feeds, YouTube, GDELT, NewsAPI) so the Origin Tracer can report the earliest sighting. `0` turns the search off |
| `SIGHTING_DAYS` | `30` | How far back the sighting search looks |
| `SIGHTING_TIMEOUT_S` | `20` | Time budget for the sighting search; sources that are slow or rate-limited are skipped |
| `SIGHTING_MAX` | `8` | Most sightings recorded per claim |
| `SIGHTING_MIN_COVERAGE` | `0.45` | How much of the claim's wording a headline must cover to count as a sighting |
| `LEAN_EMBEDDER` | `1` | One shared embedding session, run without a scratch arena and on one thread. Chroma's stock embedder reloads the ~90 MB model on every call, which pushes the process up ~140 MB each time; this matters on a 512 MB host. Same model, identical vectors. `0` restores Chroma's stock behaviour |
| `SEED_WAIT_S` | `90` | While the evidence store is being seeded at boot (only when it is nearly empty), ingest, bulk pulls and workflow runs wait up to this many seconds for it to finish instead of running on top of it. Never an error: after the wait the request goes ahead |
| `MAX_POST_AGE_DAYS` | `7` | How old a post may be and still count as live. YouTube is asked for newest-first inside this window, NewsAPI gets a matching `from` date, and every source is age-checked before analysis (undated posts are kept). `0` turns it off |
| `PULL_CLAIMS_PER_LANGUAGE` | `5` (`2` in the Docker image) | **Pull Live target:** claims to collect in each of Telugu, Hindi, English and Marathi (20 in total). `0` switches back to a fixed batch of `PULL_MAX_TOTAL` posts |
| `PULL_MAX_TRIES_PER_LANGUAGE` | `10` | Most posts analysed for one language (so at most 40 per pull, about 7 minutes). A language whose posts are mostly ordinary news ends with fewer than 5 claims instead of running on |
| `PULL_MAX_TOTAL` | `10` | Fixed-batch pulls only (`PULL_CLAIMS_PER_LANGUAGE=0`, or an explicit `max_total`): posts analysed per pull |
| `PULL_LANGUAGE_QUOTA` | `te=3,hi=2,mr=1` | Fixed-batch pulls only: slots reserved per language so regional posts are not crowded out by higher-scoring English ones (capped at 60% of the batch; empty turns it off) |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Model used by agents 1, 2 and 4 |
| `GROQ_MAX_ATTEMPTS` | `4` | Retries before a model call is abandoned |

On the calibration set, true paraphrases measured 0.13–0.65 apart and genuinely distinct claims
0.80+, so `0.70` sits in the gap between them.

---

## API

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Liveness check |
| `POST` | `/api/ingest` | Submit a single post. Optional `url` (a link to where the claim appeared), `author` and `published_at`: with a link only, the page is read (title, text, author, time) and the claim is taken from it; private or local addresses are refused. Every injected claim is also searched for online to find its earliest sighting, and runs the full pipeline including live evidence |
| `POST` | `/api/ingest/bulk` | Fetch from all live sources and run the pipeline (blocks until finished) |
| `POST` | `/api/ingest/bulk/background` | Start a live pull as a background job and return at once (what the **Pull live** button uses). Optional `per_language` sets the per-language target; `max_total` runs a fixed batch instead |
| `GET` | `/api/ingest/status` | Progress of the current or latest background pull |
| `POST` | `/api/workflow/run` | Run the full four-agent workflow on one post |
| `GET` | `/api/claims` | All stored claims with review status and audit trail |
| `GET` | `/api/claims/{id}/verify-chain` | Recompute the SHA-256 audit chain |
| `GET` / `POST` | `/api/claims/{id}/review` | Read or record the human decision |
| `POST` | `/api/claims/{id}/publish` | Export an approved correction (**simulated**) |
| `GET` / `POST` | `/api/evidence` | List or extend the evidence corpus |
| `GET` | `/api/sources` | Which ingestion sources are wired up and configured |

Each agent is also exposed individually (`/api/claims/detect`, `/trace`, `/predict-spread`,
`/draft`) for testing stages in isolation. Interactive docs at http://127.0.0.1:8000/docs

---

## Limitations

Stated plainly so the output is not over-interpreted.

- **Spread prediction is an explainable heuristic, not a validated forecast.** No labelled
  propagation dataset was available, so the risk score is weighted observed features. Reach figures
  rest on order-of-magnitude audience constants per platform.
- **Provenance is bounded by observation.** The tracer reports first-seen order *within ingested
  material*, which is not necessarily true origin in the world.
- **Publication is simulated.** Nothing is transmitted to any external platform or authority.
- **Coverage is partial.** Three sources are live; Reddit, Telegram, X and TikTok are implemented
  but inactive pending credentials. Closed messaging platforms are not reachable via public APIs.
- **Text claims only, with English at the centre.** Telugu, Hindi and Marathi posts are ingested
  and analysed (see *Languages* below), but the agents reason over an English translation of the
  claim, the evidence corpus is English, and Telugu/Hindi/Marathi translation of the output is
  machine translation. Image and video claims are out of scope.
- **Legacy audit events are unchained.** Events written before hashing was introduced carry no
  digest and are reported as `not_chained` rather than being retro-hashed — a hash computed after
  the fact would certify the current state, not the original.

---

## Project layout

```
backend/
  agents/        the four analytical agents
  ingestion/     ingestion manager + seven platform connectors
  language.py    script-based language tagging (en / hi / mr / te)
  storage/       vector store, canonical claim index, corpus seeding
  graph/         Neo4j client, Cypher operations, audit hash chain
  workflow/      LangGraph state graph and shared state
  main.py        FastAPI surface
src/
  pages/         seven functional pages
  components/    shared UI and visualisations
server.ts        Express backend-for-frontend adapter
```
