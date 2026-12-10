import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { useLanguage } from '../context/LanguageContext';
import { LANGUAGES } from '../i18n/translations';
import {
  ClaimDomain,
  DOMAIN_LABELS,
  DOMAIN_ORDER,
  IncidentClaim,
  MainAppPage,
} from '../types';
import { formatReach, severityOf, severityTone } from '../lib/ui';
import {
  EvidenceDoc,
  EvidenceFilters,
  EvidenceRefreshResult,
  EvidenceSourceType,
  EvidenceStore,
  NO_EVIDENCE_FILTERS,
  SOURCE_TYPE_LABEL,
  describeRefresh,
  domainTally,
  formatWhen,
  hasActiveEvidenceFilters,
  languageOf,
  matchesEvidence,
  newestLive,
  sourceTypeOf,
} from '../lib/evidence';

export type { EvidenceDoc, EvidenceStore } from '../lib/evidence';

const TYPE_BADGE: Record<EvidenceSourceType, string> = {
  live: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/35',
  user: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/35',
  seed: 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-subtle)]',
};

const selectClass = (active: boolean) =>
  `bg-[var(--bg-surface)] border rounded-lg px-3 py-2 text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer transition-colors ${
    active ? 'border-[var(--accent-primary)]' : 'border-[var(--border-subtle)]'
  }`;

/** Only http(s) links are rendered as links: feed data is not trusted to be a safe URL. */
const safeUrl = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : '');

interface RefreshRun {
  state: string;
  total: number;
  done: number;
  found: number;
  drafted: number;
  failed: number;
  error?: string;
}

/** Where live evidence comes from, and a button to fetch it for claims that have none yet. */
const LiveEvidencePanel = ({
  store,
  onChanged,
}: {
  store: EvidenceStore;
  onChanged: () => void;
}) => {
  const [run, setRun] = useState<RefreshRun | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const wasRunning = useRef(false);

  const poll = () =>
    fetch('/api/evidence/refresh/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((s: RefreshRun | null) => {
        if (!s) return;
        setRun(s);
        const running = s.state === 'running';
        if (running || wasRunning.current) onChanged();
        wasRunning.current = running;
        if (running) timer.current = window.setTimeout(poll, 2500);
      })
      .catch(() => {});

  useEffect(() => {
    poll();
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = () => {
    setStarting(true);
    setError('');
    fetch('/api/evidence/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((s: RefreshRun) => {
        setRun(s);
        wasRunning.current = s.state === 'running';
        window.clearTimeout(timer.current);
        if (s.state === 'running') timer.current = window.setTimeout(poll, 1500);
      })
      .catch(() => setError('Backend unavailable — could not start the search.'))
      .finally(() => setStarting(false));
  };

  const { tr } = useLanguage();
  const running = run?.state === 'running';
  const src = store.sources;

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sunken)] p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
        <span className="uppercase tracking-widest font-semibold text-[var(--text-muted)]">{tr('Live sources')}</span>
        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--page-fg)]">
          {tr('Fact-checker feeds (10 Indian languages and English)')}
        </span>
        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--page-fg)]">
          {tr('Google Fact Check')}: {src?.factcheck_api.configured ? tr('connected') : tr('not set up')}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={start}
          disabled={starting || running}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw size={13} className={running ? 'animate-spin' : ''} />
          <span>{running ? tr('Searching…') : tr('Fetch live evidence for claims without a counter-narrative')}</span>
        </button>
        <span className="text-xs text-[var(--text-muted)]">
          {tr('Every new claim already gets live evidence automatically while it is analysed.')}
        </span>
      </div>

      {run && run.state !== 'idle' && (
        <p className="text-xs text-[var(--page-fg)]" aria-live="polite">
          {run.total === 0
            ? 'Every claim already has a counter-narrative.'
            : `${running ? 'Checking' : 'Checked'} ${run.done} of ${run.total} claims · ${run.found} live document${
                run.found === 1 ? '' : 's'
              } found · ${run.drafted} counter-narrative${run.drafted === 1 ? '' : 's'} drafted${
                run.failed ? ` · ${run.failed} failed` : ''
              }`}
          {!running && run.failed > 0 && run.error ? (
            <span className="text-amber-600 dark:text-amber-300"> (last error: {run.error})</span>
          ) : null}
        </p>
      )}
      {error && <p className="text-xs text-rose-600 dark:text-rose-300">{error}</p>}
    </div>
  );
};

const EvidenceCard: React.FC<{
  doc: EvidenceDoc;
  openClaim: (id: string) => void;
}> = ({ doc, openClaim }) => {
  const { lang, tr } = useLanguage();
  const type = sourceTypeOf(doc);
  const docLang = languageOf(doc);
  const langEntry = LANGUAGES.find((l) => l.code === docLang);
  const langChipLabel = lang === 'en' ? langEntry?.label ?? docLang : langEntry?.native ?? docLang;
  const link = safeUrl(doc.url);
  const when = formatWhen(doc.fetched_at);
  const published = formatWhen(doc.published);

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] p-4 bg-[var(--bg-sunken)] flex flex-col">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className={`text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border font-semibold ${TYPE_BADGE[type]}`}>
          {tr(SOURCE_TYPE_LABEL[type])}
        </span>
        <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-[var(--accent-tint)] text-[var(--accent-primary)] border border-[var(--accent-border)] font-semibold">
          {doc.publisher || 'source'}
        </span>
        {docLang !== 'en' && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/35 font-medium">
            {tr(`Source: ${langChipLabel}`)}
          </span>
        )}
      </div>

      <p className="text-[13.5px] leading-relaxed text-[var(--page-fg)] flex-1">{tr(doc.text)}</p>

      {(link || when || published) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline underline-offset-2"
            >
              {tr('Read source')} <ExternalLink size={11} />
            </a>
          )}
          {published && <span>{tr('Published')} {published}</span>}
          {when && <span>{tr(type === 'user' ? 'Added' : 'Fetched')} {when}</span>}
        </div>
      )}

      {doc.used_by?.length ? (
        <div className="mt-3 pt-3 border-t border-[var(--border-subtle)]">
          <div className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-semibold mb-1.5">
            {tr('Rebuts')} {doc.used_by.length} {tr(doc.used_by.length === 1 ? 'claim' : 'claims')}
          </div>
          <div className="space-y-1">
            {doc.used_by.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => openClaim(u.id)}
                className="block text-left text-xs font-medium text-[var(--accent-primary)] hover:underline underline-offset-2 cursor-pointer"
              >
                “{tr(u.claim)}”
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-3 pt-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
          {tr('Not yet matched to any claim.')}
        </div>
      )}
    </div>
  );
};

export const EvidenceReviewPage = ({
  evidenceStore,
  handleAddEvidence,
  onEvidenceChanged,
  onRefreshClaimEvidence,
  incidents,
  setCurrentIncidentId,
  setPage,
  handleReviewDecision,
}: {
  evidenceStore: EvidenceStore;
  handleAddEvidence: (text: string, extra?: { url?: string; domain?: string }) => void;
  onEvidenceChanged: () => void;
  onRefreshClaimEvidence: (id: string) => Promise<EvidenceRefreshResult | null>;
  incidents: IncidentClaim[];
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
  handleReviewDecision: (id: string, approved: boolean) => void;
}) => {
  const { t, td, tr } = useLanguage();
  const [filters, setFilters] = useState<EvidenceFilters>(NO_EVIDENCE_FILTERS);
  const setFilter = <K extends keyof EvidenceFilters>(key: K, value: EvidenceFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const [domain, setDomain] = useState<ClaimDomain | 'all' | null>(null);
  const [draft, setDraft] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftDomain, setDraftDomain] = useState<ClaimDomain | ''>('');
  const [finding, setFinding] = useState<Record<string, string>>({});

  const openClaim = (id: string) => {
    setCurrentIncidentId(id);
    setPage('counter_narrative');
  };

  const findEvidence = async (id: string) => {
    setFinding((m) => ({ ...m, [id]: 'Searching fact-checker sources…' }));
    const result = await onRefreshClaimEvidence(id);
    setFinding((m) => ({
      ...m,
      [id]: result ? describeRefresh(result) : 'Could not search for evidence (backend unavailable).',
    }));
  };

  const tally = useMemo(() => domainTally(evidenceStore.documents), [evidenceStore.documents]);
  const latest = useMemo(() => newestLive(evidenceStore.documents, 4), [evidenceStore.documents]);

  const grouped = useMemo(() => {
    const filtered = evidenceStore.documents.filter((d) => domain !== null && matchesEvidence(d, filters, domain));

    const byDomain = new Map<ClaimDomain, EvidenceDoc[]>();
    for (const d of filtered) {
      const k = (d.domain || 'other') as ClaimDomain;
      if (!byDomain.has(k)) byDomain.set(k, []);
      byDomain.get(k)!.push(d);
    }
    for (const list of byDomain.values()) {
      list.sort((a, b) => (b.used_by?.length ?? 0) - (a.used_by?.length ?? 0));
    }
    return DOMAIN_ORDER.filter((d) => byDomain.has(d)).map((d) => ({
      domain: d,
      docs: byDomain.get(d)!,
    }));
  }, [evidenceStore.documents, filters, domain]);

  const shown = grouped.reduce((n, g) => n + g.docs.length, 0);
  const linked = evidenceStore.documents.filter((d) => d.used_by?.length).length;
  const liveCount = evidenceStore.by_source_type?.live ?? 0;

  const queueByDomain = useMemo(() => {
    const queue = incidents
      .filter((i) => i.humanReview.status === 'pending')
      .sort((a, b) => (b.detector?.confidence ?? 0) - (a.detector?.confidence ?? 0));
    const m = new Map<ClaimDomain, IncidentClaim[]>();
    for (const inc of queue) {
      const k = (inc.category || 'other') as ClaimDomain;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(inc);
    }
    return DOMAIN_ORDER.filter((d) => m.has(d)).map((d) => ({ domain: d, claims: m.get(d)! }));
  }, [incidents]);

  const queueCount = queueByDomain.reduce((n, g) => n + g.claims.length, 0);

  return (
    <div className="space-y-8">
      <PageHeader
        kicker={t('ev.kicker2')}
        title={t('ev.title2')}
        subtitle={t('ev.subtitle2')}
      />

      {/* ── RAG vector store ───────────────────────────────── */}
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3.5">
          <h2 className="text-xs sm:text-sm tracking-widest uppercase text-[var(--text-muted)] font-bold">
            {tr('Evidence store')}
          </h2>
          <span className="text-xs font-mono-code text-[var(--text-muted)]">
            {evidenceStore.count} {tr('indexed')} · {liveCount} {tr('live')} · {linked} {tr('linked to a claim')}
          </span>
        </div>

        <div className="premium-card p-4 sm:p-6 space-y-5">
          <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-tint)] p-3.5 text-xs text-[var(--page-fg)] leading-relaxed">
            <span className="font-bold text-[var(--accent-primary)]">
              These are published fact-checks, not misinformation.
            </span>{' '}
            <b>Live</b> evidence is fetched for each claim while it is analysed, from fact-checkers in
            the claim&rsquo;s own language. Ordinary news and social posts are never used as evidence.{' '}
            <b>Added by you</b> is what you inject below. <b>Curated</b> fact-checks were indexed in advance.
          </div>

          <LiveEvidencePanel store={evidenceStore} onChanged={onEvidenceChanged} />

          {/* Filters - shown once a subject is selected */}
          <div className={`flex flex-wrap items-center gap-2 ${domain === null ? 'hidden' : ''}`}>
            <button type="button" onClick={() => setDomain(null)} className="filter-chip">
              &larr; {t('ev.backToCategories')}
            </button>
            {domain !== null && domain !== 'all' && (
              <span className="text-xs text-[var(--text-muted)]">
                {t('ev.showingFrom')}{' '}
                <b className="text-[var(--accent-primary)]">{td(domain as ClaimDomain)}</b>
              </span>
            )}
            <select
              value={filters.source}
              onChange={(e) => setFilter('source', e.target.value as EvidenceFilters['source'])}
              aria-label="Filter by source"
              className={selectClass(filters.source !== 'all')}
            >
              <option value="all">{tr('All sources')}</option>
              <option value="live">{tr('Live')}</option>
              <option value="user">{tr('Added by you')}</option>
              <option value="seed">{tr('Curated')}</option>
            </select>
            <select
              value={filters.language}
              onChange={(e) => setFilter('language', e.target.value as EvidenceFilters['language'])}
              aria-label="Filter by language"
              className={selectClass(filters.language !== 'all')}
            >
              <option value="all">{tr('All languages')}</option>
              {LANGUAGES.slice(0, 11).map((l) => (
                <option key={l.code} value={l.code}>
                  {tr(l.label)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] px-1 cursor-pointer">
              <input
                type="checkbox"
                checked={filters.onlyUsed}
                onChange={(e) => setFilter('onlyUsed', e.target.checked)}
                className="accent-[var(--accent-primary)]"
              />
              only evidence in use
            </label>
            <input
              value={filters.query}
              onChange={(e) => setFilter('query', e.target.value)}
              placeholder="Search snippets…"
              aria-label="Search evidence"
              className="w-full sm:w-56 sm:ml-auto bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          {domain === null ? (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-bold text-[var(--page-fg)]">{t('ev.pickCategory')}</h3>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  {t('ev.pickHint').replace('{n}', String(evidenceStore.count))}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {DOMAIN_ORDER.filter((d) => (tally.get(d)?.total || 0) > 0).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDomain(d)}
                    className="text-left rounded-xl border border-[var(--border-subtle)] hover:border-[var(--accent-border)] bg-[var(--bg-sunken)] hover:bg-[var(--accent-tint)] p-4 transition-all group cursor-pointer"
                  >
                    <div className="text-sm font-bold text-[var(--page-fg)] group-hover:text-[var(--accent-primary)]">
                      {td(d)}
                    </div>
                    <div className="text-[11px] font-mono-code text-[var(--text-muted)] mt-1">
                      {tally.get(d)?.total} {t('ev.docsInCategory')}
                      {tally.get(d)?.live ? ` · ${tally.get(d)?.live} live` : ''}
                    </div>
                  </button>
                ))}
              </div>

              {latest.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-widest text-[var(--accent-primary)] mb-3">
                    {tr('Fetched most recently')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {latest.map((doc) => (
                      <EvidenceCard key={doc.id} doc={doc} openClaim={openClaim} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : evidenceStore.count === 0 ? (
            <div className="text-sm text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/35 rounded-xl p-4">
              The evidence store is empty. Counter-narrative drafting will return “no evidence” until
              evidence is fetched or indexed below.
            </div>
          ) : shown === 0 ? (
            <div className="text-sm text-[var(--text-muted)] flex flex-wrap items-center gap-3">
              No evidence matches those filters.
              {hasActiveEvidenceFilters(filters) && (
                <button type="button" onClick={() => setFilters(NO_EVIDENCE_FILTERS)} className="filter-chip">
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-7">
              {grouped.map(({ domain: d, docs }) => (
                <div key={d}>
                  <div className="flex items-center gap-2 mb-3">
                    <h3 className="text-xs font-bold uppercase tracking-widest text-[var(--accent-primary)]">
                      {td(d)}
                    </h3>
                    <span className="text-[10px] font-mono-code text-[var(--text-muted)]">{docs.length}</span>
                    <div className="flex-1 h-px bg-[var(--border-subtle)]" />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {docs.map((doc) => (
                      <EvidenceCard key={doc.id} doc={doc} openClaim={openClaim} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Inject your own evidence */}
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <div className="text-[11px] uppercase tracking-widest font-semibold text-[var(--text-muted)] mb-2">
              Inject your own evidence
            </div>
            <div className="flex flex-col gap-2.5">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={2}
                placeholder="Paste a short, factual statement from a trusted source (any supported language)…"
                aria-label="Evidence text"
                className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  placeholder="Source link (optional)"
                  aria-label="Source link"
                  className="flex-1 bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <select
                  value={draftDomain}
                  onChange={(e) => setDraftDomain(e.target.value as ClaimDomain | '')}
                  aria-label="Subject of this evidence"
                  className={selectClass(draftDomain !== '')}
                >
                  <option value="">Subject: detect automatically</option>
                  {DOMAIN_ORDER.map((d) => (
                    <option key={d} value={d}>
                      {td(d)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    handleAddEvidence(draft, { url: draftUrl.trim(), domain: draftDomain });
                    setDraft('');
                    setDraftUrl('');
                    setDraftDomain('');
                  }}
                  disabled={!draft.trim()}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] disabled:opacity-50 cursor-pointer"
                >
                  Index
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Human review queue, grouped by the same domains ── */}
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <h2 className="text-xs sm:text-sm tracking-widest uppercase text-amber-600 dark:text-amber-300 font-bold">
            {tr('Human review queue')}
          </h2>
          <span className="text-xs font-mono-code text-[var(--text-muted)]">
            {queueCount} {tr('awaiting a decision')}
          </span>
        </div>

        {queueCount === 0 ? (
          <div className="premium-card p-10 text-center text-[var(--text-muted)]">
            {tr('No claims currently require human review.')}
          </div>
        ) : (
          <div className="space-y-7">
            {queueByDomain.map(({ domain: d, claims }) => (
              <div key={d}>
                <div className="flex items-center gap-2 mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-amber-600 dark:text-amber-300">
                    {td(d)}
                  </h3>
                  <span className="text-[10px] font-mono-code text-[var(--text-muted)]">{claims.length}</span>
                  <div className="flex-1 h-px bg-[var(--border-subtle)]" />
                </div>

                <div className="space-y-4">
                  {claims.map((inc) => {
                    const sev = severityOf(inc);
                    const tone = severityTone(sev);
                    const srcCount = inc.ragDrafter?.sources?.length ?? 0;
                    return (
                      <div key={inc.id} className="premium-card p-4 sm:p-5">
                        {inc.currentStage === 'hitl_gate' && (
                          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-300 text-[10px] font-bold tracking-widest uppercase mb-2">
                            {tr('Auto-escalated - high severity')}
                          </div>
                        )}
                        <p className="text-[15px] font-semibold text-[var(--page-fg)] leading-snug">
                          “{tr(inc.claimText)}”
                        </p>
                        <div className={`flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-[11px] font-semibold uppercase tracking-wider ${tone.text}`}>
                          <span>{tr('Severity')} {tr(sev)}</span>
                          <span>{tr('Confidence')} {inc.detector?.confidence ?? '—'}%</span>
                          <span>{tr('Origin')} {inc.origin?.patientZero.username ?? '—'}</span>
                          <span>{tr('Spread')} {formatReach(inc.spread?.projected6hReachUncontained)}</span>
                          <span>{tr('Evidence')} {srcCount}</span>
                        </div>

                        {inc.detector?.reasoning && (
                          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-3 leading-relaxed">
                            <span className="font-semibold text-[var(--page-fg)]">{tr('Why flagged')}: </span>
                            {tr(inc.detector.reasoning)}
                          </p>
                        )}

                        {inc.detector?.manipulationTechniques?.length ? (
                          <div className="flex flex-wrap gap-1.5 mt-2.5">
                            {inc.detector.manipulationTechniques.map((tech, i) => (
                              <span
                                key={i}
                                className="text-[10px] uppercase font-mono-code px-2 py-0.5 rounded bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/35 font-medium"
                              >
                                {tr(tech)}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-3 leading-relaxed">
                          <span className="font-semibold text-[var(--page-fg)]">{tr('Counter-narrative')}: </span>
                          {srcCount
                            ? tr(inc.ragDrafter?.counterNarrative.fullRebuttal || '')
                            : tr(`not generated — no ${DOMAIN_LABELS[d].toLowerCase()} evidence in the store matched this claim.`)}
                        </p>

                        <div className="flex flex-wrap gap-2 mt-4">
                          <button
                            type="button"
                            onClick={() => handleReviewDecision(inc.id, true)}
                            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] cursor-pointer"
                          >
                            {tr('Approve')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewDecision(inc.id, false)}
                            className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-500/12 border border-rose-500/40 text-rose-700 dark:text-rose-300 cursor-pointer"
                          >
                            {tr('Reject')}
                          </button>
                          <button
                            type="button"
                            onClick={() => openClaim(inc.id)}
                            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--page-fg)] cursor-pointer"
                          >
                            {tr('Open full analysis')}
                          </button>
                          <button
                            type="button"
                            onClick={() => findEvidence(inc.id)}
                            disabled={finding[inc.id]?.startsWith('Searching')}
                            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--accent-primary)] disabled:opacity-60 cursor-pointer"
                          >
                            {finding[inc.id]?.startsWith('Searching')
                              ? tr('Searching…')
                              : srcCount
                                ? tr('Refresh live evidence')
                                : tr('Find live evidence')}
                          </button>
                        </div>
                        {finding[inc.id] && (
                          <p className="text-xs text-[var(--text-muted)] mt-2" aria-live="polite">
                            {finding[inc.id]}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
