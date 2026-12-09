/**
 * Evidence documents: types and the pure rules the Evidence page uses to filter,
 * label and describe them. No React in here so `npm run test:evidence` can test it.
 */
import type { ClaimDomain } from '../types';

export type EvidenceSourceType = 'live' | 'user' | 'seed';
export type EvidenceLanguage = 'en' | 'hi' | 'mr' | 'te';

export interface EvidenceDoc {
  id: string;
  text: string;
  publisher?: string;
  domain?: ClaimDomain;
  /** live = fetched for a claim, user = injected by a person, seed = indexed in advance. */
  source_type?: string;
  url?: string;
  language?: string;
  published?: string;
  fetched_at?: string;
  /** rss | newsapi | factcheck_api | manual */
  origin?: string;
  used_by?: Array<{ id: string; claim: string; category: string }>;
}

export interface EvidenceSources {
  enabled: boolean;
  rss_feeds: Record<string, number>;
  newsapi: { configured: boolean; used_today: number; daily_budget: number; blocked: boolean };
  factcheck_api: { configured: boolean };
}

export interface EvidenceStore {
  count: number;
  documents: EvidenceDoc[];
  by_source_type?: Record<string, number>;
  sources?: EvidenceSources;
}

export const EMPTY_EVIDENCE_STORE: EvidenceStore = { count: 0, documents: [] };

export interface EvidenceFilters {
  query: string;
  language: 'all' | EvidenceLanguage;
  source: 'all' | EvidenceSourceType;
  onlyUsed: boolean;
}

export const NO_EVIDENCE_FILTERS: EvidenceFilters = {
  query: '',
  language: 'all',
  source: 'all',
  onlyUsed: false,
};

/** Documents indexed before source tracking existed are the curated seed set. */
export function sourceTypeOf(d: EvidenceDoc): EvidenceSourceType {
  return d.source_type === 'live' || d.source_type === 'user' ? d.source_type : 'seed';
}

export function languageOf(d: EvidenceDoc): EvidenceLanguage {
  return d.language === 'hi' || d.language === 'mr' || d.language === 'te' ? d.language : 'en';
}

export const SOURCE_TYPE_LABEL: Record<EvidenceSourceType, string> = {
  live: 'Live',
  user: 'Added by you',
  seed: 'Curated',
};

const norm = (s: string) => s.normalize('NFC').toLowerCase();

/** Every word typed must appear in the text or the publisher (any order). */
export function matchesEvidenceQuery(d: EvidenceDoc, query: string): boolean {
  const terms = norm(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = norm(`${d.text} ${d.publisher ?? ''}`);
  return terms.every((t) => hay.includes(t));
}

export function matchesEvidence(
  d: EvidenceDoc,
  f: EvidenceFilters,
  domain: ClaimDomain | 'all' = 'all',
): boolean {
  if (domain !== 'all' && (d.domain || 'other') !== domain) return false;
  if (f.language !== 'all' && languageOf(d) !== f.language) return false;
  if (f.source !== 'all' && sourceTypeOf(d) !== f.source) return false;
  if (f.onlyUsed && !(d.used_by && d.used_by.length)) return false;
  return matchesEvidenceQuery(d, f.query);
}

export function hasActiveEvidenceFilters(f: EvidenceFilters): boolean {
  return !!f.query.trim() || f.language !== 'all' || f.source !== 'all' || f.onlyUsed;
}

/** The most recently fetched live documents, newest first. */
export function newestLive(docs: EvidenceDoc[], n: number): EvidenceDoc[] {
  return docs
    .filter((d) => sourceTypeOf(d) === 'live')
    .sort((a, b) => (b.fetched_at ?? '').localeCompare(a.fetched_at ?? ''))
    .slice(0, n);
}

/** Documents per subject, and how many of them are live, for the category tiles. */
export function domainTally(docs: EvidenceDoc[]): Map<ClaimDomain, { total: number; live: number }> {
  const m = new Map<ClaimDomain, { total: number; live: number }>();
  for (const d of docs) {
    const k = (d.domain || 'other') as ClaimDomain;
    const cur = m.get(k) ?? { total: 0, live: 0 };
    cur.total += 1;
    if (sourceTypeOf(d) === 'live') cur.live += 1;
    m.set(k, cur);
  }
  return m;
}

/** Plain-language state of the NewsAPI quota, for the sources line. */
export function describeNewsApi(s?: EvidenceSources): string {
  const n = s?.newsapi;
  if (!n || !n.configured) return 'NewsAPI: no key';
  if (n.blocked) return 'NewsAPI: limit reached for today';
  return `NewsAPI: ${n.used_today}/${n.daily_budget} requests used today`;
}

/** A date the reader can understand, or '' if it is missing or unparseable. */
export function formatWhen(iso?: string): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export interface EvidenceRefreshResult {
  claim_id?: string;
  live_found: number;
  drafted: boolean;
  narrative_status?: string;
  narrative_error?: string;
  sources?: number;
  errors?: string[];
}

/** One sentence telling the reader what a "find live evidence" run achieved. */
export function describeRefresh(r: EvidenceRefreshResult): string {
  if (r.narrative_error) {
    return `Found ${r.live_found} live document${r.live_found === 1 ? '' : 's'}, but the counter-narrative could not be written (${r.narrative_error}). Try again shortly.`;
  }
  if (r.drafted) {
    return `Found ${r.live_found} live document${r.live_found === 1 ? '' : 's'}. Counter-narrative redrafted from ${r.sources ?? r.live_found} source${(r.sources ?? 1) === 1 ? '' : 's'}.`;
  }
  if (r.live_found === 0) return 'No live evidence about this claim was found in the fact-check and news sources.';
  return `Found ${r.live_found} live document${r.live_found === 1 ? '' : 's'}, but none of them address this specific claim.`;
}
