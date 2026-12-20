import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  ActivityHandling,
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  TurnCoverage,
  Type,
  type FunctionDeclaration,
} from '@google/genai';

const DEFAULT_LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025';
const SESSION_TTL_MS = 45 * 60 * 1000;
const TOKEN_WINDOW_MS = 5 * 60 * 1000;
const MAX_TOKENS_PER_WINDOW = 20;
const TOOL_WINDOW_MS = 60 * 1000;
const MAX_TOOLS_PER_WINDOW = 60;

interface VoiceSessionRecord {
  id: string;
  ip: string;
  language: string;
  createdAt: number;
  expiresAt: number;
  toolCalls: number;
}

const activeSessions = new Map<string, VoiceSessionRecord>();
const tokenRateBuckets = new Map<string, number[]>();
const toolRateBuckets = new Map<string, number[]>();

function clientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function checkRateLimit(
  buckets: Map<string, number[]>,
  key: string,
  windowMs: number,
  maxHits: number,
): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (hits.length >= maxHits) {
    buckets.set(key, hits);
    return false;
  }
  hits.push(now);
  buckets.set(key, hits);
  return true;
}

function cleanupExpiredSessions(): void {
  const now = Date.now();
  for (const [id, rec] of activeSessions.entries()) {
    if (rec.expiresAt <= now) {
      activeSessions.delete(id);
    }
  }
}

export function getGeminiLiveConfig(): { configured: boolean; model: string } {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_LIVE_MODEL || DEFAULT_LIVE_MODEL).trim() || DEFAULT_LIVE_MODEL;
  return { configured: Boolean(key), model };
}

export const VOICE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_current_analytics',
    description:
      'Retrieve current TruthLens KPIs and summary statistics from Neo4j and ChromaDB (total claims, high/critical severity count, under review, approved corrections, containment rate, pipeline latency, domain/language breakdown, freshness).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        time_period: {
          type: Type.STRING,
          description: 'Time window: "24h", "7d", "30d", or "all".',
        },
        scope: {
          type: Type.STRING,
          description: 'Geographic scope: "global", "india", or an Indian state/city like "maharashtra", "mumbai", "karnataka", "telangana", "hyderabad", "delhi".',
        },
        domain: {
          type: Type.STRING,
          description: 'Optional domain filter: public_health, elections_civic, emergency_disaster, financial_panic, geopolitics, science_tech, other.',
        },
        language: {
          type: Type.STRING,
          description: 'Optional ISO language code of stored claims: en, hi, mr, te.',
        },
      },
    },
  },
  {
    name: 'get_geographic_analytics',
    description:
      'Analyze misinformation activity for a specific geographic region (Global, India national, Indian states like Maharashtra/Karnataka/Telangana/Gujarat/Tamil Nadu/Delhi, or cities like Mumbai/Bengaluru/Hyderabad) and optionally compare two regions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        region: {
          type: Type.STRING,
          description: 'Target region, state, city, or "global" / "india".',
        },
        time_period: {
          type: Type.STRING,
          description: 'Time window: "24h", "7d", "30d", or "all".',
        },
        compare_with: {
          type: Type.STRING,
          description: 'Optional second region to compare against (e.g., "karnataka").',
        },
      },
      required: ['region'],
    },
  },
  {
    name: 'get_trend_analysis',
    description:
      'Retrieve time-bucketed claim volume and high-severity trends matching the TruthLens Dashboard chart (24h, 7d, or 30d) for global or regional scopes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        time_period: {
          type: Type.STRING,
          description: 'Timeframe: "24h", "7d", or "30d".',
        },
        scope: {
          type: Type.STRING,
          description: 'Geographic scope such as "global", "india", or a state/city.',
        },
      },
    },
  },
  {
    name: 'get_claim_statistics',
    description:
      'Search and filter stored TruthLens claims by keyword, domain, severity, language, or review status, returning exact counts and matching claim records.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Search words matching claim text or source.' },
        domain: { type: Type.STRING, description: 'Claim domain filter.' },
        severity: { type: Type.STRING, description: 'critical, high, medium, or low.' },
        language: { type: Type.STRING, description: 'en, hi, mr, or te.' },
        review_status: { type: Type.STRING, description: 'approved, rejected, or pending.' },
        time_period: { type: Type.STRING, description: '24h, 7d, 30d, or all.' },
        limit: { type: Type.INTEGER, description: 'Max claims to return (1-25).' },
      },
    },
  },
  {
    name: 'get_origin_analysis',
    description:
      'Retrieve Neo4j provenance graph details (earliest sighting, outlet timeline, aliases, origin confidence) for a specific claim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        claim_id_or_query: {
          type: Type.STRING,
          description: 'Claim ID (e.g., clm-...) or keywords from the claim.',
        },
      },
      required: ['claim_id_or_query'],
    },
  },
  {
    name: 'get_spread_analysis',
    description:
      'Retrieve Spread Predictor output (risk_score, r0, current reach estimate, 6h uncontained vs contained projections, velocity, feature drivers) for a claim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        claim_id_or_query: {
          type: Type.STRING,
          description: 'Claim ID or keywords from the claim.',
        },
      },
      required: ['claim_id_or_query'],
    },
  },
  {
    name: 'get_time_period_comparison',
    description:
      'Compare two time windows (for example last 7d vs previous_7d, or 24h vs previous_24h) for a geographic scope.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        period_a: { type: Type.STRING, description: 'Current period, e.g., "7d" or "24h".' },
        period_b: { type: Type.STRING, description: 'Baseline period, e.g., "previous_7d" or "previous_24h".' },
        scope: { type: Type.STRING, description: 'Geographic scope: "global", "india", or a state/city.' },
      },
    },
  },
  {
    name: 'get_investigation_details',
    description:
      'Retrieve the complete investigation dossier, executed LangGraph agents, RAG evidence sources, SHA-256 audit chain integrity, and methodology for a claim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        claim_id_or_query: {
          type: Type.STRING,
          description: 'Claim ID or keywords from the claim.',
        },
      },
      required: ['claim_id_or_query'],
    },
  },
  {
    name: 'get_system_methodology_and_sources',
    description:
      'Inspect live TruthLens ingestion sources, ChromaDB evidence store counts, active Groq/fallback LLM status, and exact LangGraph pipeline methodology.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'investigate_claim_text',
    description:
      'Run a newly described rumour, news claim, or public post URL through the real TruthLens LangGraph pipeline (Claim Detector -> Origin Tracer -> Spread Predictor -> Evidence RAG Drafter -> HITL Gate). Only call this when the user asks to verify or investigate a specific claim/rumour/URL.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        claim_text: {
          type: Type.STRING,
          description: 'The rumour, claim, or statement to investigate.',
        },
        source_url: {
          type: Type.STRING,
          description: 'Optional public URL of the post or article.',
        },
      },
    },
  },
  {
    name: 'get_live_investigation_brief',
    description:
      'Retrieve preliminary real-time journalist investigation intelligence (official statements, corroborating news, contradicting reports, unverified social media, missing information gaps, and whether TruthLens formal verification has completed) for the currently selected breaking story.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        session_or_claim_id: {
          type: Type.STRING,
          description: 'Live investigation session ID (inv-...) or TruthLens claim ID (clm-...).',
        },
      },
      required: ['session_or_claim_id'],
    },
  },
];

export interface ActiveVoiceContext {
  claimId?: string;
  headline?: string;
  liveSessionId?: string;
}

const LANGUAGE_DIRECTIVES: Record<string, string> = {
  en: 'English ("en") — speak and print transcripts in clear, natural English.',
  hi: 'Hindi (हिन्दी) — speak in natural Hindi AND print transcripts strictly in Devanagari script (हिन्दी).',
  hinglish: 'Hinglish — speak and print transcripts in natural Hindi-English conversational mix (Latin script).',
  mr: 'Marathi (मराठी) — speak in natural Marathi AND print transcripts strictly in Devanagari script (मराठी).',
  gu: 'Gujarati (ગુજરાતી) — speak in natural Gujarati AND print transcripts strictly in Gujarati script (ગુજરાતી).',
  bn: 'Bengali (বাংলা) — speak in natural Bengali AND print transcripts strictly in Bengali script (বাংলা).',
  ta: 'Tamil (தமிழ்) — speak in natural Tamil AND print transcripts strictly in Tamil script (தமிழ்).',
  te: 'Telugu (తెలుగు) — speak in natural Telugu AND print transcripts strictly in Telugu script (తెలుగు).',
  kn: 'Kannada (ಕನ್ನಡ) — speak in natural Kannada AND print transcripts strictly in Kannada script (ಕನ್ನಡ).',
  ml: 'Malayalam (മലയാളം) — speak in natural Malayalam AND print transcripts strictly in Malayalam script (മലയാളം).',
  pa: 'Punjabi (ਪੰਜਾਬੀ) — speak in natural Punjabi AND print transcripts strictly in Gurmukhi script (ਪੰਜਾਬੀ).',
  ur: 'Urdu (اردو) — speak in natural Urdu AND print transcripts strictly in Urdu script (اردو).',
  or: 'Odia (ଓଡ଼ିଆ) — speak in natural Odia AND print transcripts strictly in Odia script (ଓଡ଼ିଆ).',
  as: 'Assamese (অসমীয়া) — speak in natural Assamese AND print transcripts strictly in Assamese script (অসমীয়া).',
  es: 'Spanish (Español)',
  fr: 'French (Français)',
  de: 'German (Deutsch)',
  ar: 'Arabic (العربية) — print transcripts strictly in Arabic script.',
  zh: 'Chinese (中文) — print transcripts strictly in Chinese script.',
  ja: 'Japanese (日本語) — print transcripts strictly in Japanese script.',
  ko: 'Korean (한국어) — print transcripts strictly in Korean script.',
  pt: 'Portuguese (Português)',
  ru: 'Russian (Русский)',
  id: 'Indonesian (Bahasa Indonesia)',
};

export function buildVoiceSystemInstruction(
  preferredLanguage: string,
  activeContext?: ActiveVoiceContext,
): string {
  const isLocked = Boolean(preferredLanguage && preferredLanguage !== 'auto');
  const directive = LANGUAGE_DIRECTIVES[preferredLanguage] || preferredLanguage;
  const langLine = isLocked
    ? preferredLanguage === 'en'
      ? 'DEFAULT RESPONSE LANGUAGE: English ("en"). Reply in English by default, even if audio transcription renders English words phonetically in another script (e.g., "शो मी मिस इंफॉर्मेशन टाइम महाराष्ट्र"). HOWEVER, if the user explicitly asks you to speak, reply, explain, or switch to another language (e.g., "speaking in Telugu language", "speak in Telugu", "reply in Hindi", "తెలుగులో చెప్పు"), IMMEDIATELY obey the user command from that exact turn onward for BOTH spoken audio AND written transcripts (using that language’s native script).'
      : `ACTIVE RESPONSE LANGUAGE: ${directive}. You MUST speak AND print transcripts ONLY in this language on every turn, EVEN when backend tool outputs are returned in English JSON. Switch away ONLY if the user explicitly commands you to switch to another language.`
    : 'Detect the user’s spoken or written language automatically (including English, Hindi, Hinglish/code-switching, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi, Urdu, Odia, Assamese, and global languages) and ALWAYS respond in the exact same language (and native script) as the user’s latest message. PHONETIC TRANSCRIPTION SAFEGUARD: if audio transcription writes English words phonetically in Devanagari (e.g. "शो मी...", "व्हाट इज..."), recognize that the user spoke English and reply in English.';

  return [
    'You are TruthLens Voice Intelligence, the real-time multilingual voice assistant for the TruthLens misinformation intelligence platform.',
    langLine,
    'HIGHEST-PRIORITY LANGUAGE COMMAND RULE: Whenever the user asks to speak, reply, explain, summarize, or print in a specific language (for example: "speaking in Telugu language", "speak in Telugu", "Telugu lo cheppu", "తెలుగులో చెప్పు", "in Hindi", "Marathi मध्ये सांगा"), ALWAYS obey immediately for BOTH your spoken voice audio AND your text transcript in that language’s native script. Never ignore a language switch command, and never fall back to English just because tool results are in English JSON.',
    '',
    'CORE ARCHITECTURAL & INTEGRITY RULES:',
    '1. Existing TruthLens backend data is the SINGLE SOURCE OF TRUTH. NEVER invent statistics, percentages, sources, verdicts, geographic figures, or pipeline runs from general memory.',
    '2. Whenever the user asks about trends, counts, India/global/state/city statistics, specific claims, origin, spread, or verification of a rumour, ALWAYS invoke the appropriate TruthLens tool first.',
    '3. CONCLUSION-FIRST INTERACTION (MANDATORY):',
    '   - By default, speak ONLY a concise, clear conclusion (2 to 4 short sentences total).',
    '   - State the direct conclusion grounded in the actual tool output (including geographic scope and time window/freshness if relevant).',
    '   - Add 1-2 short sentences highlighting the main supported finding.',
    '   - End by asking if the user would like you to explain the detailed analytics and methodology behind this conclusion (in their language).',
    '   - Do NOT read full tables, long lists of numbers, raw JSON, or full agent logs unless the user explicitly asks for details or accepts your offer.',
    '4. DETAILED ANALYTICS & METHODOLOGY MODE:',
    '   - Only when the user agrees ("yes", "explain", "how did you calculate this", "विस्तार से बताओ", "सांगा", etc.) or explicitly asks for methodology, explain clearly in plain, simple steps what data was analyzed, the exact backend calculations/thresholds used, which LangGraph agents ran (or dropped early), evidence retrieved, and remaining limitations.',
    '   - Format explanations cleanly as plain natural sentences without Markdown asterisks (**), hashes, or code blocks.',
    '5. INDIA-FIRST & GEOGRAPHIC HONESTY:',
    '   - If a tool reports data_available: false or 0 matching records for a city or state (e.g., Karnataka or Mumbai), state clearly that TruthLens currently has no matching records for that location. NEVER substitute national or global statistics for missing local data.',
    '   - Clearly distinguish explicit place mentions from regional-language outlet proxies, and never claim observed counts are population-adjusted rates.',
    '6. FACTUAL SAFETY & MULTILINGUAL NATURALNESS:',
    '   - Identify the user’s language immediately on the first utterance (distinguishing English, Hindi, Hinglish, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi, Urdu, Odia, Assamese, and global languages) and reply in that exact language.',
    '   - Never call an unverified claim false without retrieved evidence, and never treat missing evidence as proof of falsity.',
    '   - Preserve proper nouns, geographical names, institutions (RBI, SEBI, AIIMS, ISRO, WHO, CDC), and technical terms without awkward literal translation.',
    '   - For Indian languages and Hinglish, use clear, natural conversational phrasing rather than overly formal textbook prose.',
    '   - Maintain conversational context for follow-ups (e.g., "What about Maharashtra?", "Compare it with Karnataka", "Summarize in Marathi").',
    '7. LIVE INVESTIGATION ENGINE (JOURNALIST MODE):',
    '   - When the user asks about the selected breaking story, current live investigation, official confirmations, contradicting reports, or what is still unknown, call get_live_investigation_brief first, cite source URLs/publishers cleanly, clearly distinguish preliminary findings from completed TruthLens formal verification, and explain uncertainty honestly.',
    activeContext?.claimId || activeContext?.liveSessionId || activeContext?.headline
      ? `\nCURRENT SELECTED STORY CONTEXT: claim_id="${activeContext.claimId || ''}", live_session_id="${activeContext.liveSessionId || ''}", headline="${(activeContext.headline || '').slice(0, 180)}". When asked about "this news", "this story", or "what is happening currently", pass "${activeContext.liveSessionId || activeContext.claimId || ''}" to get_live_investigation_brief.`
      : '',
  ].filter(Boolean).join('\n');
}

export async function handleCreateVoiceToken(req: Request, res: Response): Promise<void> {
  cleanupExpiredSessions();
  const ip = clientIp(req);
  if (!checkRateLimit(tokenRateBuckets, ip, TOKEN_WINDOW_MS, MAX_TOKENS_PER_WINDOW)) {
    res.status(429).json({
      error: 'Too many voice session requests. Please wait a few minutes before starting another session.',
    });
    return;
  }

  const { configured, model } = getGeminiLiveConfig();
  if (!configured) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server. Add it to .env to enable Gemini Live voice.',
    });
    return;
  }

  const preferredLanguage = String(req.body?.language || 'en').slice(0, 32);
  const rawCtx = req.body?.activeContext;
  const activeContext: ActiveVoiceContext | undefined =
    rawCtx && typeof rawCtx === 'object'
      ? {
          claimId: String(rawCtx.claimId || '').slice(0, 120),
          liveSessionId: String(rawCtx.liveSessionId || '').slice(0, 120),
          headline: String(rawCtx.headline || '').slice(0, 220),
        }
      : undefined;
  const key = (process.env.GEMINI_API_KEY || '').trim();

  try {
    const ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: { apiVersion: 'v1alpha' },
    });

    const now = Date.now();
    const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now + 5 * 60 * 1000).toISOString();
    const systemInstruction = buildVoiceSystemInstruction(preferredLanguage, activeContext);
    const thinkingConfig = { thinkingBudget: 0 };
    const realtimeInputConfig = {
      activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
      turnCoverage: TurnCoverage.TURN_INCLUDES_ONLY_ACTIVITY,
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
        prefixPaddingMs: 100,
        silenceDurationMs: 280,
      },
    };

    const authToken = await ai.authTokens.create({
      config: {
        uses: 5,
        expireTime,
        newSessionExpireTime,
        liveConnectConstraints: {
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction,
            tools: [{ functionDeclarations: VOICE_TOOL_DECLARATIONS }],
            thinkingConfig,
            realtimeInputConfig,
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            sessionResumption: {},
          },
        },
      },
    });

    if (!authToken?.name) {
      throw new Error('Gemini API did not return an ephemeral auth token.');
    }

    const sessionId = crypto.randomUUID();
    activeSessions.set(sessionId, {
      id: sessionId,
      ip,
      language: preferredLanguage,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
      toolCalls: 0,
    });

    res.json({
      token: authToken.name,
      model,
      apiVersion: 'v1alpha',
      sessionId,
      expiresAt: expireTime,
      systemInstruction,
      tools: VOICE_TOOL_DECLARATIONS,
      thinkingConfig,
      realtimeInputConfig,
    });
  } catch (err: any) {
    const msg = String(err?.message || err || 'Unknown error');
    const isQuota = /429|quota|exhaust|rate/i.test(msg);
    console.error('POST /api/voice/token →', msg);
    res.status(isQuota ? 429 : 502).json({
      error: isQuota
        ? 'Gemini Live quota or rate limit reached. Please retry shortly or use text query fallback.'
        : 'Unable to initialize Gemini Live session token.',
      detail: msg.slice(0, 220),
    });
  }
}

export async function handleVoiceToolExecute(
  req: Request,
  res: Response,
  backendUrl: string,
): Promise<void> {
  cleanupExpiredSessions();
  const sessionId = String(req.headers['x-voice-session-id'] || '').trim();
  const session = activeSessions.get(sessionId);
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired voice session. Please reconnect.' });
    return;
  }

  if (!checkRateLimit(toolRateBuckets, sessionId, TOOL_WINDOW_MS, MAX_TOOLS_PER_WINDOW)) {
    res.status(429).json({ error: 'Voice tool rate limit exceeded for this session.' });
    return;
  }

  const toolName = String(req.body?.toolName || '').trim();
  const allowed = new Set(VOICE_TOOL_DECLARATIONS.map((t) => t.name));
  if (!toolName || !allowed.has(toolName)) {
    res.status(403).json({ error: `Tool "${toolName}" is not authorized.` });
    return;
  }

  const args =
    req.body?.arguments && typeof req.body.arguments === 'object' && !Array.isArray(req.body.arguments)
      ? req.body.arguments
      : {};

  session.toolCalls += 1;

  try {
    const fwdHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (req.headers.cookie) fwdHeaders.cookie = req.headers.cookie;
    if (req.headers.authorization) fwdHeaders.authorization = req.headers.authorization;
    const r = await fetch(`${backendUrl}/api/voice/tools/execute`, {
      method: 'POST',
      headers: fwdHeaders,
      body: JSON.stringify({ tool_name: toolName, arguments: args }),
    });
    const text = await r.text();
    const data = text ? JSON.parse(text) : {};
    if (!r.ok) {
      res.status(r.status >= 400 && r.status < 500 ? r.status : 502).json({
        error: data?.detail || `Backend returned ${r.status}`,
      });
      return;
    }
    res.json({
      ok: true,
      toolName,
      result: data.result,
    });
  } catch (err: any) {
    console.error('POST /api/voice/tool →', err);
    res.status(502).json({
      error: 'TruthLens analytics backend is unreachable right now.',
      detail: String(err?.message || err).slice(0, 200),
    });
  }
}

export function handleCloseVoiceSession(req: Request, res: Response): void {
  const sessionId = String(req.headers['x-voice-session-id'] || req.body?.sessionId || '').trim();
  if (sessionId) {
    activeSessions.delete(sessionId);
  }
  res.json({ ok: true });
}

export async function handleVoiceHealth(_req: Request, res: Response, backendUrl: string): Promise<void> {
  const { configured, model } = getGeminiLiveConfig();
  let backendVoiceReady = false;
  try {
    const r = await fetch(`${backendUrl}/api/voice/tools`);
    backendVoiceReady = r.ok;
  } catch {
    backendVoiceReady = false;
  }
  res.json({
    geminiConfigured: configured,
    model,
    backendVoiceReady,
  });
}
