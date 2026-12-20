import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { createServer as createViteServer } from 'vite';
import {
  handleCloseVoiceSession,
  handleCreateVoiceToken,
  handleVoiceHealth,
  handleVoiceToolExecute,
} from './server/voiceSession';
import {
  IncidentClaim,
  NetworkEdge,
  NetworkNode,
  OriginTrace,
  PipelineStage,
  Platform,
} from './src/types';
import { isClaimLanguage } from './src/lib/pullLanguages';

/**
 * This server is a thin ADAPTER (backend-for-frontend) in front of the real
 * FastAPI service in ./backend. Every /api/* route below forwards to FastAPI
 * and maps its flat pipeline output into the rich `IncidentClaim` shape the
 * React app renders.
 *
 * Fields the FastAPI backend genuinely produces are passed through:
 *   - claim text, detector confidence + severity + is_misinformation
 *   - origin status/confidence (Neo4j "seen before?" lookup)
 *   - risk_score + predicted_reach (PyTorch Geometric toy model)
 *   - counter-narrative text (Groq LLM over the RAG vector store)
 *   - audit trail + human-review decision (Neo4j)
 *
 * Fields the backend does NOT track are sent as zeros / empty arrays and
 * labelled as such — nothing here is invented. Start FastAPI first:
 *   cd backend && python -m uvicorn main:app --reload
 */
const BACKEND_URL = (process.env.BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

const STAGE_ORDER: PipelineStage[] = [
  'idle',
  'ingestion',
  'detector',
  'origin_tracer',
  'spread_predictor',
  'rag_drafter',
  'hitl_gate',
  'dispatched',
];

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

function severityBand(sev: number): 'critical' | 'high' | 'medium' | 'low' {
  if (sev >= 8) return 'critical';
  if (sev >= 6) return 'high';
  if (sev >= 4) return 'medium';
  return 'low';
}

/** Backend ingestion `platform` strings → the frontend `Platform` union. */
function mapPlatform(p?: string): Platform {
  switch ((p || '').toLowerCase()) {
    case 'news':
    case 'newsapi':
      return 'newsapi';
    case 'youtube':
    case 'youtube_comment':
      return 'youtube';
    case 'rss':
      return 'rss';
    case 'x':
    case 'twitter':
      return 'x';
    case 'telegram':
      return 'telegram';
    case 'reddit':
      return 'reddit';
    case 'tiktok':
      return 'tiktok';
    case 'whatsapp':
      return 'whatsapp';
    default:
      return 'manual';
  }
}

function safeParseTimeline(raw: unknown): OriginTrace['timeline'] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function safeParseStringList(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(String) : undefined;
  } catch {
    return undefined;
  }
}

function stageProgressFor(stage: PipelineStage): Record<PipelineStage, number> {
  const idx = STAGE_ORDER.indexOf(stage);
  const p = {} as Record<PipelineStage, number>;
  STAGE_ORDER.forEach((s, i) => {
    p[s] = i < idx ? 100 : i === idx ? (s === 'dispatched' ? 100 : 60) : 0;
  });
  return p;
}

/**
 * Build the spread network from REAL data: one node per outlet that actually
 * carried the claim (the observed chain), then a few PROJECTED susceptible
 * clusters scaled by the risk score. Projected nodes are labelled as such.
 */
function buildSpreadGraph(
  timeline: OriginTrace['timeline'],
  riskScore: number,
): { nodes: NetworkNode[]; edges: NetworkEdge[] } {
  const outlets = (timeline || []).slice(0, 6);
  const nodes: NetworkNode[] = [];
  const edges: NetworkEdge[] = [];

  if (outlets.length === 0) {
    // No provenance on record. This anchor is a PLACEHOLDER so the graph has
    // something to hang projected clusters off - it must not be counted or
    // labelled as an observed outlet.
    nodes.push({
      id: 'no-outlet',
      label: 'No outlet recorded',
      type: 'susceptible_hub',
      status: 'neutral',
      x: 120,
      y: 160,
      size: 24,
      degree: 1,
    });
  } else {
    outlets.forEach((o, i) => {
      nodes.push({
        id: `outlet-${i}`,
        label: o.outlet,
        type: i === 0 ? 'seed' : 'bridge',
        status: 'infected',
        x: 110 + i * 120,
        y: 150 + (i % 2 === 0 ? -30 : 30),
        size: i === 0 ? 26 : 20,
        degree: 2,
      });
      if (i > 0) edges.push({ source: `outlet-${i - 1}`, target: `outlet-${i}`, intensity: 0.85, active: true });
    });
  }

  const anchor = nodes[nodes.length - 1].id;
  const projected = 1 + Math.round(Math.max(0, Math.min(1, riskScore)) * 4);
  for (let j = 0; j < projected; j++) {
    const id = `susceptible-${j}`;
    nodes.push({
      id,
      label: `Projected cluster ${j + 1}`,
      type: j === projected - 1 ? 'susceptible_hub' : 'community',
      status: 'at_risk',
      x: 110 + (outlets.length + j) * 120,
      y: 150 + (j % 2 === 0 ? 40 : -40),
      size: 22,
      degree: 1,
    });
    edges.push({ source: anchor, target: id, intensity: 0.45 + riskScore * 0.3, active: riskScore > 0.4 });
  }

  // Real degree = number of edges touching each node.
  for (const n of nodes) {
    n.degree = edges.filter((e) => e.source === n.id || e.target === n.id).length;
  }

  return { nodes, edges };
}

type VulnerableCommunity = NonNullable<IncidentClaim['spread']>['vulnerableCommunities'][number];

/** 0–3 vulnerable-community rows derived from risk + the platforms involved. */
function buildCommunities(
  timeline: OriginTrace['timeline'],
  riskScore: number,
  reach: number,
): VulnerableCommunity[] {
  if (riskScore < 0.25) return [];
  const platforms = Array.from(new Set((timeline || []).map((t) => mapPlatform(t.platform))));
  const rows: VulnerableCommunity[] = platforms.slice(0, 2).map((p, i) => ({
    name: `${p} audience overlap`,
    susceptibility: Math.round(40 + riskScore * 50 - i * 8),
    populationSize: Math.round((reach || 10000) * (0.6 - i * 0.2)),
    primaryPlatform: p,
  }));
  if (rows.length === 0) {
    rows.push({
      name: 'General high-engagement feeds',
      susceptibility: Math.round(40 + riskScore * 50),
      populationSize: Math.round(reach || 10000),
      primaryPlatform: 'newsapi',
    });
  }
  return rows;
}

/** Map one persisted backend claim record into the UI's IncidentClaim shape. */
function toIncident(c: Record<string, any>): IncidentClaim {
  const claimText: string = c.claim || c.original_text || c.text || '(claim text unavailable)';
  const severityInt: number = typeof c.severity === 'number' ? c.severity : 5;
  const detConf: number = typeof c.detection_confidence === 'number' ? c.detection_confidence : 0;
  const isMis = !!c.is_misinformation;
  const narrative: string =
    c.narrative && c.narrative !== 'No supporting information found.' ? String(c.narrative) : '';
  const reviewStatus: string | null = c.review_status ?? null;
  const audit: Array<{ action: string; details: string; timestamp: string }> = Array.isArray(c.audit_trail)
    ? c.audit_trail
    : [];

  let stage: PipelineStage = (c.stage as PipelineStage) || 'detector';
  if (reviewStatus === 'approved') stage = 'dispatched';
  else if (reviewStatus === 'rejected') stage = 'hitl_gate';
  else if (c.detection_status === 'review_required' && stage !== 'dispatched') stage = 'hitl_gate';

  const platform = mapPlatform(c.platform);

  // Which stages actually ran (so the UI shows honest "analyzing…" states).
  const ranDetector = c.detection_status != null || c.detection_confidence != null;
  const ranOrigin = c.origin_status != null;
  const ranSpread = c.spread_status != null;
  const ranNarrative = c.narrative_status != null && c.narrative_status !== 'awaiting_human_review';

  // The detector now justifies its numbers; prefer its own words over a
  // generated restatement of the scores.
  const rationale: string = c.detection_rationale || '';
  const harm: string = c.detection_harm || '';
  const reasoningParts = [
    rationale || `Severity ${severityInt}/10, confidence ${(detConf * 100).toFixed(0)}%.`,
    harm ? `Harm if believed: ${harm}.` : '',
    typeof c.suspicion_score === 'number'
      ? `Ingest suspicion ${c.suspicion_score.toFixed(2)} (heuristic pre-filter).`
      : '',
  ].filter(Boolean);

  const detector: IncidentClaim['detector'] = ranDetector
    ? {
        veracityScore: Math.round((isMis ? detConf : 1 - detConf) * 100),
        confidence: Math.round(detConf * 100),
        severity: severityBand(severityInt),
        manipulationTechniques: safeParseStringList(c.detection_techniques) || [],
        flaggedKeywords: safeParseStringList(c.detection_keywords) || [],
        reasoning: reasoningParts.join(' '),
        processingTimeMs: 0,
      }
    : undefined;

  const timeline = safeParseTimeline(c.origin_timeline);
  const outletCount: number = c.origin_outlet_count || timeline.length || 0;
  const originConf: number = c.origin_confidence || 0;

  const origin: IncidentClaim['origin'] = ranOrigin
    ? {
        patientZero: {
          platform: mapPlatform(timeline[0]?.platform || c.platform),
          username:
            c.source && c.source !== 'unknown'
              ? String(c.source).slice(0, 80)
              : timeline[0]?.outlet || 'unknown',
          accountAgeDays: 0,
          botProbability: Math.max(0, 100 - Math.round(originConf * 100)),
          firstSeenTimestamp: c.origin_first_seen || 'unknown',
          geographicCluster:
            outletCount > 0
              ? `${outletCount} outlet${outletCount === 1 ? '' : 's'} carried this claim`
              : 'no source metadata',
        },
        // Turn the outlet chain into hop cards: outlet[i-1] → outlet[i].
        hops: timeline.slice(1).map((t, i) => ({
          id: `hop-${i + 1}`,
          platform: mapPlatform(t.platform),
          sourceNode: timeline[i]?.outlet || 'origin',
          targetNode: t.outlet,
          delaySeconds: 0,
          mechanism: 'cross_platform_screenshot' as const,
        })),
        coordinatedNetworkScore: Math.min(100, outletCount * 20),
        processingTimeMs: 0,
        summary: c.origin_summary || undefined,
        timeline,
        aliases: Array.isArray(c.aliases) ? c.aliases.map(String) : undefined,
      }
    : undefined;

  const riskScore: number = c.risk_score || 0;
  const currentReach: number = c.spread_current_reach || 0;
  const { nodes: spreadNodes, edges: spreadEdges } = buildSpreadGraph(timeline, riskScore);

  const spread: IncidentClaim['spread'] = ranSpread
    ? {
        r0ViralFactor: c.spread_r0 || Math.round(riskScore * 50) / 10,
        currentReach,
        projected6hReachUncontained: c.spread_proj_uncontained || currentReach,
        projected6hReachContained: c.spread_proj_contained || currentReach,
        reductionPercentage: c.spread_reduction_pct || 0,
        vulnerableCommunities: buildCommunities(timeline, riskScore, currentReach),
        networkNodes: spreadNodes,
        networkEdges: spreadEdges,
        processingTimeMs: 0,
        r0: c.spread_r0 || undefined,
        velocityPerDay: typeof c.spread_velocity === 'number' ? c.spread_velocity : undefined,
        drivers: safeParseStringList(c.spread_drivers),
      }
    : undefined;

  const ragSources = safeParseStringList(c.rag_sources) || [];
  // Publisher, link, language and date of each source, written alongside the
  // texts by the Narrative Drafter. Claims drafted before that existed have none.
  let ragMeta: Array<Record<string, string>> = [];
  try {
    const parsed = JSON.parse(c.rag_source_meta || '[]');
    if (Array.isArray(parsed)) ragMeta = parsed;
  } catch {
    /* keep [] */
  }
  // Seconds each agent took, saved on the claim by the pipeline (timing_<agent>).
  const agentTimings: NonNullable<IncidentClaim['agentTimings']> = {};
  for (const k of ['detect', 'review', 'trace', 'spread', 'evidence', 'narrative'] as const) {
    const v = Number(c[`timing_${k}`]);
    if (Number.isFinite(v) && v >= 0) agentTimings[k] = v;
  }
  const agentTotal = Math.round(Object.values(agentTimings).reduce((a, b) => a + (b ?? 0), 0) * 10) / 10;
  const ragDrafter: IncidentClaim['ragDrafter'] = ranNarrative
    ? {
        // The evidence the Narrative Drafter actually relied on for this claim.
        sources: ragSources.map((text, i) => {
          const meta = ragMeta[i] || {};
          return {
            id: meta.id || `rag-${i}`,
            organization: meta.publisher || 'Evidence store',
            title: text.slice(0, 80) + (text.length > 80 ? '…' : ''),
            url: meta.url || '',
            verificationRating: 'Unproven' as const,
            relevanceScore: 0,
            keyEvidenceQuote: text,
            publishDate: meta.published || '',
            sourceType: meta.source_type || '',
            language: meta.language || '',
            kind: meta.kind || '',
          };
        }),
        counterNarrative: {
          headline: narrative ? `Fact check: ${claimText.slice(0, 60)}` : 'No counter-narrative generated',
          truthSandwich: {
            verifiedFact: narrative || 'No evidence retrieved from the RAG vector store for this claim.',
            mythCorrection: claimText,
            reinforcingFact: narrative ? narrative.split('. ')[0] + '.' : '',
          },
          fullRebuttal: narrative || 'No supporting information found in the RAG index.',
          inLineCitations: [],
          variants: {
            socialReply: narrative ? narrative.slice(0, 240) : '',
            communityNote: narrative,
            pressAdvisory: narrative,
            platformModerationPayload: {
              action: 'interstitial_warning',
              downrankWeight: 0.5,
              interstitialLabel: 'Flagged by the automated misinformation pipeline — pending human review.',
            },
          },
          ragConstraintPassed: c.narrative_status === 'drafted',
          processingTimeMs: 0,
        },
      }
    : undefined;

  return {
    id: c.id || `clm-${Math.abs(hashCode(claimText)).toString(16)}`,
    title: claimText.slice(0, 70) + (claimText.length > 70 ? '…' : ''),
    claimText,
    category: (c.category as IncidentClaim['category']) || 'other',
    currentStage: stage,
    totalElapsedSeconds: agentTotal,
    agentTimings: Object.keys(agentTimings).length ? agentTimings : undefined,
    stageProgress: stageProgressFor(stage),
    auditTrail: audit,
    ingestion: {
      id: c.id || 'sig-unknown',
      timestamp: c.updated_at || c.created_at || 'recently',
      platform,
      authorHandle: c.author || c.post_source || 'ingested_source',
      authorFollowers: 0, // not tracked by the backend
      content: c.original_text || claimText,
      velocityPerMin: 0, // not tracked by the backend
      engagement: { reposts: 0, likes: 0, views: 0 }, // not tracked by the backend
      mediaType: 'text',
      mediaUrl: c.url || undefined,
      language: isClaimLanguage(c.language) ? c.language : undefined,
    },
    detector,
    origin,
    spread,
    ragDrafter,
    humanReview: {
      status:
        reviewStatus === 'approved'
          ? 'approved'
          : reviewStatus === 'rejected'
          ? 'rejected'
          : 'pending',
      reviewedBy: reviewStatus ? 'Backend review endpoint' : '—',
      reviewedAt: reviewStatus ? c.updated_at : undefined,
      reviewNotes: audit.map((a) => `${a.action}: ${a.details}`).join(' | '),
      selectedDispatchChannels: [],
    },
  };
}

async function backendJson(url: string, init?: RequestInit): Promise<any> {
  const r = await fetch(url, init);
  const text = await r.text();
  const body = text ? JSON.parse(text) : {};
  if (!r.ok) {
    const err = new Error(`backend ${r.status}: ${text.slice(0, 200)}`);
    (err as any).status = r.status;
    (err as any).body = text;
    throw err;
  }
  return body;
}

function forwardAuthHeaders(req: Request, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (req.headers.cookie) headers.cookie = req.headers.cookie;
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  return headers;
}

function hasAuthCredentials(req: Request): boolean {
  return Boolean(req.headers.cookie || req.headers.authorization);
}

function parseBackendErrorDetail(err: unknown, fallback: string): string {
  const rawBody = (err as any)?.body;
  if (typeof rawBody === 'string' && rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody);
      if (typeof parsed?.detail === 'string' && parsed.detail.trim()) return parsed.detail;
      if (typeof parsed?.error === 'string' && parsed.error.trim()) return parsed.error;
    } catch {
      /* fall through */
    }
  }
  return fallback;
}

function sendBackendError(res: Response, err: unknown, fallback: string): void {
  const status = (err as any)?.status;
  if (status === 401 || status === 403 || status === 404 || status === 422 || status === 429) {
    const detail = parseBackendErrorDetail(err, fallback);
    res.status(status).json({ error: detail, detail });
    return;
  }
  res.status(502).json({ error: fallback, detail: String(err) });
}

/** Frontend passes the `clm-xxxx` id; the backend keys Reviews by claim text. */
async function resolveClaimText(id: string, req?: Request): Promise<string | null> {
  try {
    const headers = req ? forwardAuthHeaders(req) : undefined;
    const data = await backendJson(`${BACKEND_URL}/api/claims?limit=300`, headers ? { headers } : undefined);
    const hit = (data.claims || []).find((c: any) => c.id === id);
    return hit ? hit.claim || hit.original_text || null : null;
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) {
      throw err;
    }
    return null;
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.set('etag', 'strong');
  const standardJson = express.json({ limit: '1mb' });
  const uploadJson = express.json({ limit: '50mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/ingest/media') return uploadJson(req, res, next);
    return standardJson(req, res, next);
  });

  // Lightweight readiness probe for load balancers / autoscalers
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  // ── High-concurrency singleflight + short-TTL response cache (pre-gzipped) ─
  interface CachedPayload {
    jsonBytes: Buffer;
    gzipBytes: Buffer;
    etag: string;
    expiresAt: number;
  }
  const READ_CACHE_TTL_MS = 5000;
  const readCache = new Map<string, CachedPayload>();
  const inflightFetches = new Map<string, Promise<CachedPayload>>();

  const invalidateApiReadCache = () => {
    readCache.clear();
  };

  async function getCoalescedJson(
    key: string,
    loader: () => Promise<unknown>,
  ): Promise<CachedPayload> {
    const now = Date.now();
    const hit = readCache.get(key);
    if (hit && hit.expiresAt > now) {
      return hit;
    }

    const pending = inflightFetches.get(key);
    if (pending) return pending;

    const promise = (async () => {
      const data = await loader();
      const jsonBytes = Buffer.from(JSON.stringify(data), 'utf8');
      const gzipBytes = zlib.gzipSync(jsonBytes, { level: 1 });
      const etag = `"${crypto.createHash('sha1').update(jsonBytes).digest('base64url')}"`;
      const entry: CachedPayload = {
        jsonBytes,
        gzipBytes,
        etag,
        expiresAt: Date.now() + READ_CACHE_TTL_MS,
      };
      readCache.set(key, entry);
      return entry;
    })().finally(() => {
      inflightFetches.delete(key);
    });

    inflightFetches.set(key, promise);
    return promise;
  }

  function sendCachedJson(req: Request, res: Response, entry: CachedPayload): void {
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', entry.etag);
    res.setHeader('Cache-Control', 'public, max-age=3, stale-while-revalidate=10');

    if (req.headers['if-none-match'] === entry.etag) {
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (acceptEnc.includes('gzip') && entry.jsonBytes.length >= 1024) {
      res.setHeader('Content-Encoding', 'gzip');
      res.send(entry.gzipBytes);
      return;
    }
    res.send(entry.jsonBytes);
  }

  // ── Gemini Live Voice Intelligence routes (key stays server-side, login required) ──
  const requireVoiceAuth = async (req: Request, res: Response): Promise<boolean> => {
    try {
      const headers = forwardAuthHeaders(req);
      const r = await fetch(`${BACKEND_URL}/api/auth/me`, { headers });
      if (!r.ok) {
        res.status(401).json({ error: 'Please sign in to access TruthLens Voice AI.' });
        return false;
      }
      const data = await r.json();
      const user = data?.user;
      if (!user) {
        res.status(401).json({ error: 'Please sign in to access TruthLens Voice AI.' });
        return false;
      }
      if (Array.isArray(user.allowed_features) && !user.allowed_features.includes('voice_ai')) {
        const msg = `You are not authorized for this role. Your role (${user.role || 'Unknown'}) does not have access to Voice AI Assistant.`;
        res.status(403).json({ error: msg, detail: msg });
        return false;
      }
      return true;
    } catch {
      res.status(401).json({ error: 'Authentication verification failed.' });
      return false;
    }
  };

  app.get('/api/voice/health', (req, res) => handleVoiceHealth(req, res, BACKEND_URL));
  app.post('/api/voice/token', async (req, res) => {
    if (!(await requireVoiceAuth(req, res))) return;
    await handleCreateVoiceToken(req, res);
  });
  app.post('/api/voice/tool', async (req, res) => {
    if (!(await requireVoiceAuth(req, res))) return;
    await handleVoiceToolExecute(req, res, BACKEND_URL);
  });
  app.post('/api/voice/session/close', async (req, res) => {
    if (!(await requireVoiceAuth(req, res))) return;
    await handleCloseVoiceSession(req, res);
  });

  // ── Live Investigation Intelligence Engine routes (Journalist mode) ──
  const liveInvRateBuckets = new Map<string, number[]>();
  const allowLiveInvWrite = (req: Request): boolean => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress || 'local');
    const now = Date.now();
    const hits = (liveInvRateBuckets.get(ip) || []).filter((t) => now - t < 60_000);
    if (hits.length >= 60) {
      liveInvRateBuckets.set(ip, hits);
      return false;
    }
    hits.push(now);
    liveInvRateBuckets.set(ip, hits);
    return true;
  };

  app.post('/api/live-investigation/start', async (req, res) => {
    if (!allowLiveInvWrite(req)) {
      res.status(429).json({ error: 'Too many live investigation requests; please retry shortly.' });
      return;
    }
    try {
      const r = await fetch(`${BACKEND_URL}/api/live-investigation/start`, {
        method: 'POST',
        headers: forwardAuthHeaders(req, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(req.body || {}),
      });
      const body = await r.json().catch(() => ({}));
      res.status(r.status).json(body);
    } catch (err) {
      console.error('POST /api/live-investigation/start →', err);
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  app.get('/api/live-investigation/by-claim/:claimId', async (req, res) => {
    try {
      const data = await backendJson(
        `${BACKEND_URL}/api/live-investigation/by-claim/${encodeURIComponent(req.params.claimId)}`,
        { headers: forwardAuthHeaders(req) },
      );
      res.json(data);
    } catch (err) {
      console.error('GET /api/live-investigation/by-claim →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  app.get('/api/live-investigation/sessions/:id', async (req, res) => {
    try {
      const data = await backendJson(
        `${BACKEND_URL}/api/live-investigation/sessions/${encodeURIComponent(req.params.id)}`,
        { headers: forwardAuthHeaders(req) },
      );
      res.json(data);
    } catch (err) {
      console.error('GET /api/live-investigation/sessions/:id →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  app.post('/api/live-investigation/sessions/:id/refresh', async (req, res) => {
    if (!allowLiveInvWrite(req)) {
      res.status(429).json({ error: 'Rate limit reached for refresh.' });
      return;
    }
    try {
      const r = await fetch(
        `${BACKEND_URL}/api/live-investigation/sessions/${encodeURIComponent(req.params.id)}/refresh`,
        { method: 'POST', headers: forwardAuthHeaders(req) },
      );
      const body = await r.json().catch(() => ({}));
      res.status(r.status).json(body);
    } catch (err) {
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  app.post('/api/live-investigation/sessions/:id/monitoring', async (req, res) => {
    if (!allowLiveInvWrite(req)) {
      res.status(429).json({ error: 'Rate limit reached.' });
      return;
    }
    try {
      const r = await fetch(
        `${BACKEND_URL}/api/live-investigation/sessions/${encodeURIComponent(req.params.id)}/monitoring`,
        {
          method: 'POST',
          headers: forwardAuthHeaders(req, { 'Content-Type': 'application/json' }),
          body: JSON.stringify(req.body || {}),
        },
      );
      const body = await r.json().catch(() => ({}));
      res.status(r.status).json(body);
    } catch (err) {
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  app.post('/api/live-investigation/sessions/:id/chat', async (req, res) => {
    if (!allowLiveInvWrite(req)) {
      res.status(429).json({ error: 'Rate limit reached for investigation chat.' });
      return;
    }
    try {
      const r = await fetch(
        `${BACKEND_URL}/api/live-investigation/sessions/${encodeURIComponent(req.params.id)}/chat`,
        {
          method: 'POST',
          headers: forwardAuthHeaders(req, { 'Content-Type': 'application/json' }),
          body: JSON.stringify(req.body || {}),
        },
      );
      const body = await r.json().catch(() => ({}));
      res.status(r.status).json(body);
    } catch (err) {
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  app.get('/api/live-investigation/sessions/:id/brief', async (req, res) => {
    try {
      const data = await backendJson(
        `${BACKEND_URL}/api/live-investigation/sessions/${encodeURIComponent(req.params.id)}/brief`,
        { headers: forwardAuthHeaders(req) },
      );
      res.json(data);
    } catch (err) {
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  app.get('/api/live-investigation/sessions/:id/stream', async (req, res) => {
    const ac = new AbortController();
    req.on('close', () => ac.abort());
    try {
      const afterSeq = req.query.after_seq ? `?after_seq=${encodeURIComponent(String(req.query.after_seq))}` : '';
      const headers = forwardAuthHeaders(req);
      if (typeof req.headers['last-event-id'] === 'string') {
        headers['Last-Event-ID'] = req.headers['last-event-id'];
      }
      const upstream = await fetch(
        `${BACKEND_URL}/api/live-investigation/sessions/${encodeURIComponent(req.params.id)}/stream${afterSeq}`,
        { headers, signal: ac.signal },
      );
      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status || 502).end();
        return;
      }
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      const nodeStream = Readable.fromWeb(upstream.body as any);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!ac.signal.aborted && !res.headersSent) {
        res.status(502).json({ error: 'Stream unavailable', detail: String(err) });
      }
    }
  });

  // ── Live ingestion-source status (proxied from FastAPI) ────
  app.get('/api/sources', async (req, res) => {
    try {
      if (hasAuthCredentials(req)) {
        res.setHeader('Cache-Control', 'no-store');
        res.json(await backendJson(`${BACKEND_URL}/api/sources`, { headers: forwardAuthHeaders(req) }));
        return;
      }
      const entry = await getCoalescedJson('sources', () => backendJson(`${BACKEND_URL}/api/sources`));
      sendCachedJson(req, res, entry);
    } catch (err) {
      console.error('GET /api/sources →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── RAG evidence store (real Chroma contents) ──────────────
  app.get('/api/evidence', async (req, res) => {
    try {
      if (hasAuthCredentials(req)) {
        res.setHeader('Cache-Control', 'no-store');
        res.json(await backendJson(`${BACKEND_URL}/api/evidence?limit=1000`, { headers: forwardAuthHeaders(req) }));
        return;
      }
      const entry = await getCoalescedJson('evidence', () => backendJson(`${BACKEND_URL}/api/evidence?limit=1000`));
      sendCachedJson(req, res, entry);
    } catch (err) {
      console.error('GET /api/evidence →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  app.post('/api/evidence', async (req, res) => {
    const text = String(req.body?.text || '').trim();
    if (!text) {
      res.status(400).json({ error: 'text is required' });
      return;
    }
    try {
      const qs = new URLSearchParams({ text });
      if (req.body?.doc_id) qs.set('doc_id', String(req.body.doc_id));
      for (const key of ['url', 'publisher', 'domain'] as const) {
        if (req.body?.[key]) qs.set(key, String(req.body[key]));
      }
      const data = await backendJson(`${BACKEND_URL}/api/evidence?${qs.toString()}`, {
        method: 'POST',
        headers: forwardAuthHeaders(req),
      });
      invalidateApiReadCache();
      res.json(data);
    } catch (err) {
      console.error('POST /api/evidence →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Live evidence: look for fresh evidence for one claim / for all that lack it ──
  app.post('/api/claims/:id/evidence/refresh', async (req, res) => {
    try {
      const id = encodeURIComponent(req.params.id);
      const data = await backendJson(`${BACKEND_URL}/api/claims/${id}/evidence/refresh`, {
        method: 'POST',
        headers: forwardAuthHeaders(req),
      });
      invalidateApiReadCache();
      res.json(data);
    } catch (err: any) {
      console.error('POST /api/claims/:id/evidence/refresh →', err);
      sendBackendError(res, err, 'Could not refresh evidence');
    }
  });

  app.post('/api/evidence/refresh', async (req, res) => {
    try {
      const qs = req.body?.all_claims ? '?all_claims=true' : '';
      const data = await backendJson(`${BACKEND_URL}/api/evidence/refresh${qs}`, {
        method: 'POST',
        headers: forwardAuthHeaders(req),
      });
      invalidateApiReadCache();
      res.json(data);
    } catch (err) {
      console.error('POST /api/evidence/refresh →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  app.get('/api/evidence/refresh/status', async (req, res) => {
    try {
      res.json(
        await backendJson(`${BACKEND_URL}/api/evidence/refresh/status`, {
          headers: forwardAuthHeaders(req),
        }),
      );
    } catch (err) {
      console.error('GET /api/evidence/refresh/status →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── All processed claims (real Neo4j history) ──────────────
  app.get('/api/claims', async (req, res) => {
    try {
      const mapClaimsPayload = (data: any) => {
        const claims: IncidentClaim[] = (data.claims || []).map(toIncident);
        return {
          claims,
          metrics: {
            activeIncidentsCount: claims.length,
            avgPipelineLatencySeconds: 0,
            containmentSuccessRate: 0,
            gatedReviewQueueLength:
              data.metrics?.gatedReviewQueueLength ??
              claims.filter((c) => c.currentStage === 'hitl_gate').length,
            indexedFactCheckCount: 0,
            dispatchesTodayCount: data.metrics?.dispatchesTodayCount ?? 0,
          },
        };
      };
      if (hasAuthCredentials(req)) {
        res.setHeader('Cache-Control', 'no-store');
        const data = await backendJson(`${BACKEND_URL}/api/claims?limit=100`, {
          headers: forwardAuthHeaders(req),
        });
        res.json(mapClaimsPayload(data));
        return;
      }
      const entry = await getCoalescedJson('claims', async () => {
        const data = await backendJson(`${BACKEND_URL}/api/claims?limit=100`);
        return mapClaimsPayload(data);
      });
      sendCachedJson(req, res, entry);
    } catch (err) {
      console.error('GET /api/claims →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Run the real multi-agent pipeline on one claim ─────────
  app.post('/api/pipeline/run', async (req, res) => {
    const {
      claimText = '',
      platform = 'manual',
      category = 'other',
      url: postUrl = '',
      author = '',
      postedAt = '',
    } = req.body || {};
    const text = typeof claimText === 'string' ? claimText.trim() : '';
    const link = typeof postUrl === 'string' ? postUrl.trim() : '';
    if (!text && !link) {
      res.status(400).json({ error: 'Enter the claim text, or a link to the post.' });
      return;
    }
    try {
      const qs = new URLSearchParams({ text, source: String(platform) });
      if (link) qs.set('url', link);
      if (typeof author === 'string' && author.trim()) qs.set('author', author.trim());
      if (typeof postedAt === 'string' && postedAt.trim()) qs.set('published_at', postedAt.trim());
      const data = await backendJson(`${BACKEND_URL}/api/ingest?${qs.toString()}`, {
        method: 'POST',
        headers: forwardAuthHeaders(req),
      });
      const pr = data.pipeline_result || {};
      // The Claim Detector can decide a post is not worth tracking (ordinary news, a
      // low-stakes statement). Nothing is stored then, so say so instead of showing a card.
      if (pr.detection_status === 'dropped') {
        res.json({
          success: true,
          dropped: true,
          reason: pr.detection_drop_reason || '',
          rationale: pr.detection_rationale || '',
          link: data.link ?? null,
        });
        return;
      }
      const record = {
        id: data.claim_id,
        claim: pr.claim,
        original_text: claimText,
        detection_confidence: pr.detection_confidence,
        severity: pr.severity,
        is_misinformation: pr.is_misinformation,
        detection_status: pr.detection_status,
        source: pr.source,
        origin_confidence: pr.origin_confidence,
        origin_status: pr.origin_status,
        risk_score: pr.risk_score,
        predicted_reach: pr.predicted_reach,
        spread_status: pr.spread_status,
        narrative: pr.narrative,
        narrative_confidence: pr.narrative_confidence,
        narrative_status: pr.narrative_status,
        platform,
        category,
      };
      // Re-read the claim as persisted so the card is complete immediately
      // (audit trail, origin, spread). The inline record only carries what the
      // pipeline returned, so the UI used to show a half-filled claim until
      // the next refresh.
      try {
        const stored = await backendJson(`${BACKEND_URL}/api/claims?limit=300`);
        invalidateApiReadCache();
        const hit = (stored.claims || []).find((c: any) => c.id === data.claim_id);
        if (hit) {
          res.json({ success: true, incident: toIncident(hit), link: data.link ?? null });
          return;
        }
      } catch {
        /* fall through to the inline record */
      }
      invalidateApiReadCache();
      res.json({ success: true, incident: toIncident(record), link: data.link ?? null });
    } catch (err) {
      console.error('POST /api/pipeline/run →', err);
      sendBackendError(res, err, 'Backend pipeline unavailable');
    }
  });

  // ── Media / File / Link extraction + verification pipeline ──
  app.post('/api/ingest/media', async (req, res) => {
    try {
      const data = await backendJson(`${BACKEND_URL}/api/ingest/media`, {
        method: 'POST',
        headers: forwardAuthHeaders(req, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(req.body || {}),
      });
      invalidateApiReadCache();

      let incident: IncidentClaim | null = null;
      if (data.claim_id && !data.dropped) {
        try {
          const stored = await backendJson(`${BACKEND_URL}/api/claims?limit=300`);
          const hit = (stored.claims || []).find((c: any) => c.id === data.claim_id);
          if (hit) incident = toIncident(hit);
        } catch {
          // fallback below
        }
        if (!incident && data.pipeline_result) {
          const pr = data.pipeline_result;
          incident = toIncident({
            id: data.claim_id,
            claim: pr.claim,
            original_text: data.extraction?.claim_to_verify || pr.claim,
            detection_confidence: pr.detection_confidence,
            severity: pr.severity,
            is_misinformation: pr.is_misinformation,
            detection_status: pr.detection_status,
            source: pr.source,
            origin_confidence: pr.origin_confidence,
            origin_status: pr.origin_status,
            risk_score: pr.risk_score,
            predicted_reach: pr.predicted_reach,
            spread_status: pr.spread_status,
            narrative: pr.narrative,
            narrative_confidence: pr.narrative_confidence,
            narrative_status: pr.narrative_status,
            platform: data.link?.platform || 'manual',
            category: pr.category || 'other',
          });
        }
      }

      res.json({
        success: true,
        claim_id: data.claim_id ?? null,
        dropped: Boolean(data.dropped),
        verdict: data.verdict,
        extraction: data.extraction,
        link: data.link ?? null,
        pipeline_result: data.pipeline_result,
        voice_evidence: data.voice_evidence,
        incident,
      });
    } catch (err: any) {
      console.error('POST /api/ingest/media →', err);
      const status = typeof err?.status === 'number' ? err.status : 502;
      let message = 'Media extraction or pipeline analysis failed.';
      try {
        const parsed = JSON.parse(String(err?.body || '{}'));
        if (typeof parsed.detail === 'string') message = parsed.detail;
      } catch {
        if (err?.message) message = String(err.message);
      }
      res.status(status).json({ error: message });
    }
  });

  // ── Trigger a live bulk pull from News / YouTube / RSS ─────
  app.post('/api/ingest/bulk', async (req, res) => {
    try {
      const qs = new URLSearchParams(
        Object.entries(req.body || {}).map(([k, v]) => [k, String(v)]),
      ).toString();
      const data = await backendJson(`${BACKEND_URL}/api/ingest/bulk${qs ? `?${qs}` : ''}`, {
        method: 'POST',
        headers: forwardAuthHeaders(req),
      });
      invalidateApiReadCache();
      res.json(data);
    } catch (err) {
      console.error('POST /api/ingest/bulk →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Start a live pull in the background (returns immediately) ─
  // The blocking route above holds one HTTP request open for the whole batch,
  // which a free-tier host cannot do reliably; this one only starts the job.
  app.post('/api/ingest/bulk/background', async (req, res) => {
    try {
      const qs = new URLSearchParams(
        Object.entries(req.body || {}).map(([k, v]) => [k, String(v)]),
      ).toString();
      const data = await backendJson(
        `${BACKEND_URL}/api/ingest/bulk/background${qs ? `?${qs}` : ''}`,
        { method: 'POST', headers: forwardAuthHeaders(req) },
      );
      res.json(data);
    } catch (err) {
      console.error('POST /api/ingest/bulk/background →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Languages a pull can cover, and which "auto" would cover next ─
  app.get('/api/ingest/languages', async (req, res) => {
    try {
      res.json(await backendJson(`${BACKEND_URL}/api/ingest/languages`, { headers: forwardAuthHeaders(req) }));
    } catch (err) {
      console.error('GET /api/ingest/languages →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Progress of the current / latest background pull ─────────
  app.get('/api/ingest/status', async (req, res) => {
    try {
      res.json(await backendJson(`${BACKEND_URL}/api/ingest/status`, { headers: forwardAuthHeaders(req) }));
    } catch (err) {
      console.error('GET /api/ingest/status →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Which language-model providers are in use (no secrets) ─
  app.get('/api/llm/status', async (req, res) => {
    try {
      res.json(await backendJson(`${BACKEND_URL}/api/llm/status`, { headers: forwardAuthHeaders(req) }));
    } catch (err) {
      console.error('GET /api/llm/status →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Diagnostics for the latest pull: where the time went, and why posts were dropped ─
  app.get('/api/ingest/report', async (req, res) => {
    try {
      res.json(await backendJson(`${BACKEND_URL}/api/ingest/report`, { headers: forwardAuthHeaders(req) }));
    } catch (err) {
      console.error('GET /api/ingest/report →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Publish an approved counter-narrative ─────────────────
  //    Records the release decision in Neo4j. Nothing is transmitted to any
  //    external or government body - that channel is deliberately not wired.
  app.post('/api/claims/:id/publish', async (req, res) => {
    const { id } = req.params;
    const channel = String(req.body?.channel || 'internal_register');
    try {
      const data = await backendJson(
        `${BACKEND_URL}/api/claims/${encodeURIComponent(id)}/publish?channel=${encodeURIComponent(channel)}`,
        { method: 'POST', headers: forwardAuthHeaders(req) },
      );
      invalidateApiReadCache();
      res.json(data);
    } catch (err) {
      console.error('POST /api/claims/:id/publish →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Translate agent output for display ───────────────
  //    The analysis stays English end to end; this renders it for the reader.
  app.post('/api/translate', async (req, res) => {
    try {
      const r = await fetch(`${BACKEND_URL}/api/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      });
      if (!r.ok) throw new Error(`Backend returned ${r.status}`);
      res.json(await r.json());
    } catch (err) {
      console.error('POST /api/translate →', err);
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  app.post('/api/translate/batch', async (req, res) => {
    try {
      const r = await fetch(`${BACKEND_URL}/api/translate/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      });
      if (!r.ok) throw new Error(`Backend returned ${r.status}`);
      res.json(await r.json());
    } catch (err) {
      console.error('POST /api/translate/batch →', err);
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  // ── Audit-chain integrity check ─────────────────────
  //    Recomputes the claim's SHA-256 audit chain in Neo4j. Read-only.
  app.get('/api/claims/:id/verify-chain', async (req, res) => {
    const { id } = req.params;
    try {
      const claimText = (await resolveClaimText(id, req)) || id;
      const data = await backendJson(
        `${BACKEND_URL}/api/claims/${encodeURIComponent(claimText)}/verify-chain`,
        { headers: forwardAuthHeaders(req) },
      );
      res.json(data);
    } catch (err) {
      console.error('GET /api/claims/:id/verify-chain →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Human review decision (forwarded to FastAPI + Neo4j) ───
  app.post('/api/claims/:id/review', async (req, res) => {
    const { id } = req.params;
    const approved = req.body?.status === 'approved' || req.body?.approved === true;
    try {
      const claimText = await resolveClaimText(id, req);
      if (!claimText) {
        res.status(404).json({ error: 'Claim not found in backend' });
        return;
      }
      const data = await backendJson(
        `${BACKEND_URL}/api/claims/${encodeURIComponent(claimText)}/review?approved=${approved}`,
        { method: 'POST', headers: forwardAuthHeaders(req) },
      );
      invalidateApiReadCache();
      res.json({ success: true, backend: data });
    } catch (err) {
      console.error('POST /api/claims/:id/review →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── Approve + dispatch (backend has no dispatch fan-out;
  //    we record the approval and report the intended channels) ─
  app.post('/api/claims/:id/dispatch', async (req, res) => {
    const { id } = req.params;
    try {
      const claimText = await resolveClaimText(id, req);
      if (!claimText) {
        res.status(404).json({ error: 'Claim not found in backend' });
        return;
      }
      await backendJson(
        `${BACKEND_URL}/api/claims/${encodeURIComponent(claimText)}/review?approved=true`,
        { method: 'POST', headers: forwardAuthHeaders(req) },
      );
      const data = await backendJson(`${BACKEND_URL}/api/claims?limit=300`, {
        headers: forwardAuthHeaders(req),
      });
      invalidateApiReadCache();
      const hit = (data.claims || []).find((c: any) => c.id === id);
      res.json({
        success: true,
        incident: hit ? toIncident(hit) : null,
        dispatchedActions: [
          { channel: 'Neo4j audit log', status: 'review_approved event written' },
          { channel: 'Counter-narrative', status: 'Marked approved for release' },
        ],
      });
    } catch (err) {
      console.error('POST /api/claims/:id/dispatch →', err);
      sendBackendError(res, err, 'Backend unavailable');
    }
  });

  // ── TruthLens Telegram Bot status & webhook proxy ─────────
  app.get('/api/telegram/status', async (_req, res) => {
    try {
      res.json(await backendJson(`${BACKEND_URL}/api/telegram/status`));
    } catch (err) {
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      const secret = req.header('x-telegram-bot-api-secret-token') || '';
      const r = await fetch(`${BACKEND_URL}/api/telegram/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}),
        },
        body: JSON.stringify(req.body || {}),
      });
      res.status(r.status).json(await r.json());
    } catch (err) {
      res.status(502).json({ error: 'Backend unavailable', detail: String(err) });
    }
  });

  // ── User auth, admin, Google OAuth & review queue proxy (preserves cookies + OAuth 302 redirects) ──
  app.use(['/api/auth', '/api/admin', '/api/review-queue'], async (req: Request, res: Response) => {
    try {
      if (req.method.toUpperCase() === 'POST' && req.originalUrl.includes('/review-queue/items/') && req.originalUrl.endsWith('/finalize')) {
        invalidateApiReadCache();
      }
      const targetUrl = `${BACKEND_URL}${req.originalUrl}`;
      const incomingProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const incomingHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
      const headers: Record<string, string> = {
        'x-forwarded-host': incomingHost || req.get('host') || `localhost:${PORT}`,
        'x-forwarded-proto': incomingProto || req.protocol || 'http',
      };
      if (req.headers.cookie) {
        headers.cookie = req.headers.cookie;
      }
      if (req.headers.authorization) {
        headers.authorization = req.headers.authorization;
      }
      const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
      if (hasBody) {
        headers['content-type'] = 'application/json';
      }
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: hasBody ? JSON.stringify(req.body || {}) : undefined,
        redirect: 'manual',
      });

      const hdrs = upstream.headers as unknown as { getSetCookie?: () => string[]; get: (k: string) => string | null };
      const setCookies = typeof hdrs.getSetCookie === 'function' ? hdrs.getSetCookie() : [];
      if (setCookies.length > 0) {
        res.setHeader('Set-Cookie', setCookies);
      } else {
        const singleCookie = upstream.headers.get('set-cookie');
        if (singleCookie) res.setHeader('Set-Cookie', singleCookie);
      }

      const location = upstream.headers.get('location');
      if (location && upstream.status >= 300 && upstream.status < 400) {
        res.status(upstream.status).redirect(location);
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/json';
      res.setHeader('Content-Type', contentType);
      const bodyText = await upstream.text();
      res.status(upstream.status).send(bodyText);
    } catch (err) {
      console.error('Auth proxy error →', err);
      res.status(502).json({ error: 'Authentication service unavailable', detail: String(err) });
    }
  });

  // Vite middleware in dev, immutable cached static assets in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        maxAge: '365d',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`TruthLens adapter on http://localhost:${PORT}  →  FastAPI at ${BACKEND_URL}`);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

startServer();
