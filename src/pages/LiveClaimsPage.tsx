import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { ClaimDomain, DOMAIN_LABELS, DOMAIN_ORDER, IncidentClaim, MainAppPage } from '../types';
import { PageHeader } from '../components/ui/PageHeader';
import { useLanguage } from '../context/LanguageContext';
import { LanguageBadge, OriginalPost } from '../components/LanguageBadge';
import { LANGUAGES } from '../i18n/translations';
import { formatReach, reviewLabel, severityOf, severityTone, STAGE_LABEL } from '../lib/ui';
import {
  ClaimFilters,
  NO_FILTERS,
  REVIEW_STATUSES,
  SEVERITIES,
  SORT_OPTIONS,
  SortKey,
  applyFilters,
  claimDomain,
  claimLanguage,
  claimReview,
  facetCounts,
  hasActiveFilters,
  sortClaims,
} from '../lib/claimFilters';

export const LiveClaimsPage = ({
  incidents,
  setCurrentIncidentId,
  setPage,
}: {
  incidents: IncidentClaim[];
  currentIncident: IncidentClaim;
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
}) => {
  const { t, td } = useLanguage();
  const [filters, setFilters] = useState<ClaimFilters>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey>('recent');
  const setFilter = <K extends keyof ClaimFilters>(key: K, value: ClaimFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const filtered = useMemo(
    () => sortClaims(applyFilters(incidents, filters), sort),
    [incidents, filters, sort],
  );

  // Each row's counts reflect every OTHER active filter and the search, so a number
  // always matches what you would see after clicking it.
  const languageCounts = useMemo(() => facetCounts(incidents, filters, 'language', claimLanguage), [incidents, filters]);
  const domainCounts = useMemo(() => facetCounts(incidents, filters, 'domain', claimDomain), [incidents, filters]);
  const severityCounts = useMemo(() => facetCounts(incidents, filters, 'severity', severityOf), [incidents, filters]);
  const reviewCounts = useMemo(() => facetCounts(incidents, filters, 'review', claimReview), [incidents, filters]);
  const total = (m: Map<string, number>) => [...m.values()].reduce((a, n) => a + n, 0);

  // Domains that exist in the data at all, so choosing one never makes its chip vanish.
  const presentDomains = useMemo(() => new Set(incidents.map(claimDomain)), [incidents]);
  const filtering = hasActiveFilters(filters);

  const chip = (active: boolean, count: number, label: React.ReactNode, onClick: () => void, key?: string) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`filter-chip ${active ? 'active' : ''} ${count === 0 && !active ? 'opacity-50' : ''}`}
    >
      {label} ({count})
    </button>
  );

  return (
    <div className="space-y-6">
      <PageHeader kicker={t('claims.kicker')} title={t('claims.title')} live subtitle={t('claims.subtitle')} />
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[220px] max-w-xl">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
            <input
              type="text"
              value={filters.query}
              onChange={(e) => setFilter('query', e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setFilter('query', '')}
              placeholder="Search claims, original posts, sources, keywords…"
              aria-label="Search claims"
              className="w-full bg-slate-950 border border-slate-700 rounded-md pl-9 pr-9 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            />
            {filters.query && (
              <button
                type="button"
                onClick={() => setFilter('query', '')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-200"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <label className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-slate-500">
            Sort
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sort claims"
              className="bg-slate-950 border border-slate-700 rounded-md px-3 py-2 text-xs normal-case tracking-normal text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
          </label>
          {filtering && (
            <button
              type="button"
              onClick={() => setFilters(NO_FILTERS)}
              className="px-3 py-2 rounded-md border border-slate-700 text-xs text-slate-300 hover:border-cyan-500"
            >
              Clear all filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-[10px] uppercase tracking-widest text-slate-500 mr-1">Language</span>
          {chip(filters.language === 'all', total(languageCounts), 'All', () => setFilter('language', 'all'))}
          {LANGUAGES.map((l) =>
            chip(filters.language === l.code, languageCounts.get(l.code) ?? 0, l.native, () => setFilter('language', l.code), l.code),
          )}
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-[10px] uppercase tracking-widest text-slate-500 mr-1">Domain</span>
          {chip(filters.domain === 'all', total(domainCounts), 'All', () => setFilter('domain', 'all'))}
          {DOMAIN_ORDER.filter((d) => presentDomains.has(d) || filters.domain === d).map((d) =>
            chip(filters.domain === d, domainCounts.get(d) ?? 0, td(d), () => setFilter('domain', d), d),
          )}
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-[10px] uppercase tracking-widest text-slate-500 mr-1">Severity</span>
          {chip(filters.severity === 'all', total(severityCounts), 'All', () => setFilter('severity', 'all'))}
          {SEVERITIES.map((sv) =>
            chip(
              filters.severity === sv,
              severityCounts.get(sv) ?? 0,
              <span className="inline-flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${severityTone(sv).bar}`} />
                <span className="uppercase">{sv}</span>
              </span>,
              () => setFilter('severity', sv),
              sv,
            ),
          )}
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-[10px] uppercase tracking-widest text-slate-500 mr-1">Status</span>
          {chip(filters.review === 'all', total(reviewCounts), 'All', () => setFilter('review', 'all'))}
          {REVIEW_STATUSES.map((r) =>
            chip(filters.review === r, reviewCounts.get(r) ?? 0, <span className="uppercase">{r}</span>, () => setFilter('review', r), r),
          )}
        </div>

        <p className="text-xs text-slate-500" aria-live="polite">
          Showing <b className="text-slate-300">{filtered.length}</b> of {incidents.length} claims
        </p>
      </div>
      <div className="grid gap-4">
        {filtered.length === 0 && (
          <div className="premium-card p-10 text-center text-slate-500 space-y-3">
            <p>
              {incidents.length === 0
                ? 'No claims yet. Press PULL LIVE to fetch some.'
                : 'No claims match your search or filters.'}
            </p>
            {incidents.length > 0 && filtering && (
              <button
                type="button"
                onClick={() => setFilters(NO_FILTERS)}
                className="px-3 py-2 rounded-md border border-slate-700 text-xs text-slate-300 hover:border-cyan-500"
              >
                Clear all filters
              </button>
            )}
          </div>
        )}
        {filtered.map((inc) => {
          const sev = severityOf(inc);
          const tone = severityTone(sev);
          return (
            <div key={inc.id} className="premium-card p-5 flex flex-col lg:flex-row lg:items-center gap-4">
              <div className="flex-1">
                <div className="flex flex-wrap items-center gap-3 text-xs mb-2">
                  <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
                  <span className="font-mono text-slate-500">{inc.id}</span>
                  <span className="px-2 py-0.5 rounded border border-slate-700 bg-slate-800/60 text-slate-300 uppercase tracking-widest">
                    {DOMAIN_LABELS[(inc.category || 'other') as ClaimDomain]}
                  </span>
                  <span className={`px-2 py-0.5 rounded border uppercase tracking-widest font-bold ${tone.text} ${tone.border} ${tone.bg}`}>
                    {sev}
                  </span>
                  <LanguageBadge incident={inc} />
                  <span className="text-slate-500">{inc.ingestion.timestamp}</span>
                </div>
                <p className="text-slate-100">“{inc.claimText}”</p>
                <OriginalPost incident={inc} />
                <div className="flex flex-wrap gap-4 mt-3 text-[11px] uppercase tracking-wider text-slate-400">
                  <span>Confidence {inc.detector?.confidence ?? '—'}%</span>
                  <span>Origin {inc.origin?.patientZero.username ?? 'Tracing…'}</span>
                  <span>Spread {formatReach(inc.spread?.currentReach)}</span>
                  <span>Evidence {inc.ragDrafter ? 'Indexed' : 'Pending'}</span>
                  <span>Stage {STAGE_LABEL[inc.currentStage]}</span>
                  <span>Status {reviewLabel(inc)}</span>
                </div>
              </div>
              <button
                onClick={() => {
                  setCurrentIncidentId(inc.id);
                  setPage('investigation');
                }}
                className="px-4 py-2 rounded-md bg-slate-800 border border-slate-600 text-sm font-semibold"
              >
                Investigate
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
