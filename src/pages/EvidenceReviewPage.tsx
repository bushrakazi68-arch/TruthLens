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
  live: 'bg-cyan-950 text-cyan-300 border-cyan-800',
  user: 'bg-violet-950 text-violet-300 border-violet-800',
  seed: 'bg-slate-900 text-slate-400 border-slate-700',
};

const selectClass = (active: boolean) =>
  `bg-slate-950 border rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 ${
    active ? 'border-cyan-500/70' : 'border-slate-700'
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
        if (running || wasRunning.current) onChanged(); // keep the list live, then once more at the end
        wasRunning.current = running;
        if (running) timer.current = window.setTimeout(poll, 2500);
      })
      .catch(() => {});

  // Pick up a run that is already going (for example after a page reload).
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

  const running = run?.state === 'running';
  const src = store.sources;

  return (
    <div className="rounded-md border border-slate-700/80 bg-slate-900/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
        <span className="uppercase tracking-widest text-slate-500">Live sources</span>
        <span className="px-2 py-0.5 rounded border border-slate-700">
          Fact-checker feeds · हिंदी · मराठी · తెలుగు · English
        </span>
        <span className="px-2 py-0.5 rounded border border-slate-700">
          Google Fact Check: {src?.factcheck_api.configured ? 'connected' : 'not set up'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={start}
          disabled={starting || running}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-md bg-cyan-600 text-white disabled:opacity-60"
        >
          <RefreshCw size={13} className={running ? 'animate-spin' : ''} />
          {running ? 'Searching…' : 'Fetch live evidence for claims without a counter-narrative'}
        </button>
        <span className="text-xs text-slate-500">
          Every new claim already gets live evidence automatically while it is analysed.
        </span>
      </div>

      {run && run.state !== 'idle' && (
        <p className="text-xs text-slate-300" aria-live="polite">
          {run.total === 0
            ? 'Every claim already has a counter-narrative.'
            : `${running ? 'Checking' : 'Checked'} ${run.done} of ${run.total} claims · ${run.found} live document${
                run.found === 1 ? '' : 's'
              } found · ${run.drafted} counter-narrative${run.drafted === 1 ? '' : 's'} drafted${
                run.failed ? ` · ${run.failed} failed` : ''
              }`}
          {!running && run.failed > 0 && run.error ? (
            <span className="text-amber-300/90"> (last error: {run.error})</span>
          ) : null}
        </p>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </div>
  );
};

const EvidenceCard: React.FC<{
  doc: EvidenceDoc;
  openClaim: (id: string) => void;
}> = ({ doc, openClaim }) => {
  const type = sourceTypeOf(doc);
  const lang = languageOf(doc);
  const nativeLang = LANGUAGES.find((l) => l.code === lang)?.native ?? lang;
  const link = safeUrl(doc.url);
  const when = formatWhen(doc.fetched_at);
  const published = formatWhen(doc.published);

  return (
    <div className="rounded-xl border border-slate-800 p-4 bg-slate-950/40 flex flex-col">
      <div className="flex flex-wrap items-center gap-2 mb-1.5">
        <span className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${TYPE_BADGE[type]}`}>
          {SOURCE_TYPE_LABEL[type]}
        </span>
        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
          {doc.publisher || 'source'}
        </span>
        {lang !== 'en' && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950/60 text-amber-300 border border-amber-900">
            {nativeLang}
          </span>
        )}
      </div>

      <p className="text-sm text-slate-200 flex-1">{doc.text}</p>

      {(link || when || published) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 underline underline-offset-2"
            >
              Read source <ExternalLink size={11} />
            </a>
          )}
          {published && <span>Published {published}</span>}
          {when && <span>{type === 'user' ? 'Added' : 'Fetched'} {when}</span>}
        </div>
      )}

      {doc.used_by?.length ? (
        <div className="mt-3 pt-3 border-t border-slate-800">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">
            Rebuts {doc.used_by.length} claim{doc.used_by.length === 1 ? '' : 's'}
          </div>
          <div className="space-y-1">
            {doc.used_by.map((u) => (
              <button
                key={u.id}
                onClick={() => openClaim(u.id)}
                className="block text-left text-xs text-cyan-400 hover:text-cyan-300 underline underline-offset-2"
              >
                “{u.claim}”
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-3 pt-3 border-t border-slate-800 text-[11px] text-slate-600">
          Not yet matched to any claim.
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
  const { t, td } = useLanguage();
  const [filters, setFilters] = useState<EvidenceFilters>(NO_EVIDENCE_FILTERS);
  const setFilter = <K extends keyof EvidenceFilters>(key: K, value: EvidenceFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));
  // Nothing is listed until a subject is chosen: the corpus runs to well over
  // a hundred documents and dumping them all at once is unreadable.
  const [domain, setDomain] = useState<ClaimDomain | 'all' | null>(null);
  const [draft, setDraft] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftDomain, setDraftDomain] = useState<ClaimDomain | ''>('');
  // Per-claim "find live evidence" outcome, keyed by claim id.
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

  /** Document count per subject across the whole corpus, for the chooser. */
  const tally = useMemo(() => domainTally(evidenceStore.documents), [evidenceStore.documents]);
  const latest = useMemo(() => newestLive(evidenceStore.documents, 4), [evidenceStore.documents]);

  /** Filter + group evidence by subject domain, most-used first. */
  const grouped = useMemo(() => {
    const filtered = evidenceStore.documents.filter((d) => domain !== null && matchesEvidence(d, filters, domain));

    const byDomain = new Map<ClaimDomain, EvidenceDoc[]>();
    for (const d of filtered) {
      const k = (d.domain || 'other') as ClaimDomain;
      if (!byDomain.has(k)) byDomain.set(k, []);
      byDomain.get(k)!.push(d);
    }
    for (const list of byDomain.values()) {
      // Most used first; among equals the freshest (list order is newest first).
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

  /** Claims awaiting a human decision, grouped by the same domains. */
  const queueByDomain = useMemo(() => {
    // Everything the pipeline has analysed and no human has ruled on yet.
    // Previously this only listed claims escalated to `hitl_gate`, so the
    // queue sat empty while analysed claims had nowhere to be reviewed.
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
    <div className="space-y-10">
      <PageHeader
        kicker={t('ev.kicker2')}
        title={t('ev.title2')}
        subtitle={t('ev.subtitle2')}
      />

      {/* ── RAG vector store ───────────────────────────────── */}
      <section>
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-sm tracking-widest uppercase text-slate-400 font-bold">
            Evidence store
          </h2>
          <span className="text-xs text-slate-500">
            {evidenceStore.count} indexed · {liveCount} live · {linked} linked to a claim
          </span>
        </div>

        <div className="premium-card p-6 space-y-5">
          <div className="rounded-md border border-cyan-900/60 bg-cyan-950/20 p-3 text-xs text-slate-300">
            <span className="font-bold text-cyan-300">These are published fact-checks, not misinformation.</span>{' '}
            <b>Live</b> evidence is fetched for each claim while it is analysed, from fact-checkers in
            the claim&rsquo;s own language. Ordinary news and social posts are never used as evidence. <b>Added by you</b> is what you inject below.{' '}
            <b>Curated</b> fact-checks were indexed in advance. The Narrative Drafter can only assert what
            it finds here, and ignores anything about a different claim. Where a document was used to
            rebut a claim, that claim is linked underneath it.
          </div>

          <LiveEvidencePanel store={evidenceStore} onChanged={onEvidenceChanged} />

          {/* Filters - only meaningful once a subject has been chosen */}
          <div className={`flex flex-wrap items-center gap-2 ${domain === null ? 'hidden' : ''}`}>
            <button onClick={() => setDomain(null)} className="filter-chip">
              &larr; {t('ev.backToCategories')}
            </button>
            {domain !== null && domain !== 'all' && (
              <span className="text-xs text-slate-400">
                {t('ev.showingFrom')}{' '}
                <b className="text-cyan-300">{td(domain as ClaimDomain)}</b>
              </span>
            )}
            <select
              value={filters.source}
              onChange={(e) => setFilter('source', e.target.value as EvidenceFilters['source'])}
              aria-label="Filter by source"
              className={`${selectClass(filters.source !== 'all')} ml-2`}
            >
              <option value="all">All sources</option>
              <option value="live">Live</option>
              <option value="user">Added by you</option>
              <option value="seed">Curated</option>
            </select>
            <select
              value={filters.language}
              onChange={(e) => setFilter('language', e.target.value as EvidenceFilters['language'])}
              aria-label="Filter by language"
              className={selectClass(filters.language !== 'all')}
            >
              <option value="all">All languages</option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label === l.native ? l.label : `${l.label} · ${l.native}`}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-slate-400 ml-2 cursor-pointer">
              <input
                type="checkbox"
                checked={filters.onlyUsed}
                onChange={(e) => setFilter('onlyUsed', e.target.checked)}
                className="accent-cyan-500"
              />
              only evidence in use
            </label>
            <input
              value={filters.query}
              onChange={(e) => setFilter('query', e.target.value)}
              placeholder="Search snippets…"
              aria-label="Search evidence"
              className="ml-auto bg-slate-950 border border-slate-700 rounded-md px-3 py-2 text-xs text-slate-200 w-56 focus:outline-none focus:border-cyan-500"
            />
          </div>

          {domain === null ? (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-bold text-slate-200">{t('ev.pickCategory')}</h3>
                <p className="text-xs text-slate-500 mt-1">
                  {t('ev.pickHint').replace('{n}', String(evidenceStore.count))}
                </p>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {DOMAIN_ORDER.filter((d) => (tally.get(d)?.total || 0) > 0).map((d) => (
                  <button
                    key={d}
                    onClick={() => setDomain(d)}
                    className="text-left rounded-lg border border-slate-700 hover:border-cyan-500 bg-slate-900/40 hover:bg-cyan-950/30 p-4 transition-all group"
                  >
                    <div className="text-sm font-bold text-slate-100 group-hover:text-cyan-300">
                      {td(d)}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-1">
                      {tally.get(d)?.total} {t('ev.docsInCategory')}
                      {tally.get(d)?.live ? ` · ${tally.get(d)?.live} live` : ''}
                    </div>
                  </button>
                ))}
              </div>

              {latest.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-widest text-cyan-300 mb-3">
                    Fetched most recently
                  </h3>
                  <div className="grid md:grid-cols-2 gap-3">
                    {latest.map((doc) => (
                      <EvidenceCard key={doc.id} doc={doc} openClaim={openClaim} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : evidenceStore.count === 0 ? (
            <div className="text-sm text-amber-300/80 border border-amber-800/50 rounded-md p-4">
              The evidence store is empty. Counter-narrative drafting will return “no evidence” until
              evidence is fetched or indexed below.
            </div>
          ) : shown === 0 ? (
            <div className="text-sm text-slate-500 flex flex-wrap items-center gap-3">
              No evidence matches those filters.
              {hasActiveEvidenceFilters(filters) && (
                <button onClick={() => setFilters(NO_EVIDENCE_FILTERS)} className="filter-chip">
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-7">
              {grouped.map(({ domain: d, docs }) => (
                <div key={d}>
                  <div className="flex items-center gap-2 mb-3">
                    <h3 className="text-xs font-bold uppercase tracking-widest text-cyan-300">
                      {td(d)}
                    </h3>
                    <span className="text-[10px] font-mono text-slate-600">{docs.length}</span>
                    <div className="flex-1 h-px bg-slate-800" />
                  </div>
                  <div className="grid md:grid-cols-2 gap-3">
                    {docs.map((doc) => (
                      <EvidenceCard key={doc.id} doc={doc} openClaim={openClaim} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Inject your own evidence — written to the same store the drafter reads */}
          <div className="border-t border-slate-800 pt-4">
            <div className="text-[11px] uppercase tracking-widest text-slate-500 mb-2">
              Inject your own evidence
            </div>
            <div className="flex flex-col gap-2">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={2}
                placeholder="Paste a short, factual statement from a trusted source (any of the four languages)…"
                aria-label="Evidence text"
                className="bg-slate-950 border border-slate-700 rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  placeholder="Source link (optional)"
                  aria-label="Source link"
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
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
                  onClick={() => {
                    handleAddEvidence(draft, { url: draftUrl.trim(), domain: draftDomain });
                    setDraft('');
                    setDraftUrl('');
                    setDraftDomain('');
                  }}
                  disabled={!draft.trim()}
                  className="px-4 py-2 text-xs font-bold rounded-md bg-cyan-600 text-white disabled:opacity-50"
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
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-sm tracking-widest uppercase text-amber-300 font-bold">
            Human review queue
          </h2>
          <span className="text-xs text-slate-500">{queueCount} awaiting a decision</span>
        </div>

        {queueCount === 0 ? (
          <div className="premium-card p-10 text-center text-slate-500">
            No claims currently require human review.
          </div>
        ) : (
          <div className="space-y-7">
            {queueByDomain.map(({ domain: d, claims }) => (
              <div key={d}>
                <div className="flex items-center gap-2 mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-amber-300/80">
                    {td(d)}
                  </h3>
                  <span className="text-[10px] font-mono text-slate-600">{claims.length}</span>
                  <div className="flex-1 h-px bg-slate-800" />
                </div>

                <div className="space-y-4">
                  {claims.map((inc) => {
                    const sev = severityOf(inc);
                    const tone = severityTone(sev);
                    const srcCount = inc.ragDrafter?.sources?.length ?? 0;
                    return (
                      <div key={inc.id} className="premium-card p-5">
                        {inc.currentStage === 'hitl_gate' && (
                          <div className="flex items-center gap-2 text-amber-300 text-[10px] font-bold tracking-widest uppercase mb-2">
                            ⚠ Auto-escalated - high severity
                          </div>
                        )}
                        <p className="text-slate-100">“{inc.claimText}”</p>
                        <div className={`flex flex-wrap gap-4 mt-3 text-[11px] uppercase tracking-wider ${tone.text}`}>
                          <span>Severity {sev}</span>
                          <span>Confidence {inc.detector?.confidence ?? '—'}%</span>
                          <span>Origin {inc.origin?.patientZero.username ?? '—'}</span>
                          <span>Spread {formatReach(inc.spread?.projected6hReachUncontained)}</span>
                          <span>Evidence {srcCount} src</span>
                        </div>

                        {inc.detector?.reasoning && (
                          <p className="text-sm text-slate-400 mt-3">
                            <span className="text-slate-500">Why flagged: </span>
                            {inc.detector.reasoning}
                          </p>
                        )}

                        {inc.detector?.manipulationTechniques?.length ? (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {inc.detector.manipulationTechniques.map((tech, i) => (
                              <span
                                key={i}
                                className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-900"
                              >
                                {tech}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        <p className="text-sm text-slate-400 mt-3">
                          <span className="text-slate-500">Counter-narrative: </span>
                          {srcCount
                            ? inc.ragDrafter?.counterNarrative.fullRebuttal
                            : `not generated — no ${DOMAIN_LABELS[d].toLowerCase()} evidence in the store matched this claim.`}
                        </p>

                        <div className="flex flex-wrap gap-2 mt-4">
                          <button
                            onClick={() => handleReviewDecision(inc.id, true)}
                            className="px-4 py-2 text-xs font-bold rounded-md bg-emerald-600 text-white"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => handleReviewDecision(inc.id, false)}
                            className="px-4 py-2 text-xs font-bold rounded-md bg-rose-950 border border-rose-700 text-rose-200"
                          >
                            Reject
                          </button>
                          <button
                            onClick={() => openClaim(inc.id)}
                            className="px-4 py-2 text-xs font-bold rounded-md bg-slate-800 border border-slate-600"
                          >
                            Open full analysis
                          </button>
                          {/* Always offered: a claim that already has sources can still be
                              re-searched, e.g. when a fact-check was published after it was analysed. */}
                          <button
                            onClick={() => findEvidence(inc.id)}
                            disabled={finding[inc.id]?.startsWith('Searching')}
                            className="px-4 py-2 text-xs font-bold rounded-md bg-cyan-950 border border-cyan-700 text-cyan-200 disabled:opacity-60"
                          >
                            {finding[inc.id]?.startsWith('Searching')
                              ? 'Searching…'
                              : srcCount
                                ? 'Refresh live evidence'
                                : 'Find live evidence'}
                          </button>
                        </div>
                        {finding[inc.id] && (
                          <p className="text-xs text-slate-400 mt-2" aria-live="polite">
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
