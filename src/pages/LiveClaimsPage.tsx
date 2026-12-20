import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  HelpCircle,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { ClaimDomain, DOMAIN_LABELS, DOMAIN_ORDER, IncidentClaim, MainAppPage } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { LanguageBadge, OriginalPost } from '../components/LanguageBadge';
import { LANGUAGES } from '../i18n/translations';
import { reviewLabel, severityOf, severityTone } from '../lib/ui';
import { isUnverified } from '../lib/counterNarrativeShare';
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

interface LiveClaimsPageProps {
  incidents: IncidentClaim[];
  currentIncident?: IncidentClaim;
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
  /** Text typed in the global search box in the header. Combined with the filters below. */
  searchQuery?: string;
}

function relativeTimeLabel(tsRaw?: string): string {
  if (!tsRaw) return 'Recently';
  const ts = Date.parse(tsRaw);
  if (Number.isNaN(ts)) return tsRaw;
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

// Session state so returning via the Investigation back arrow resumes exact scroll & filters
let savedLiveClaimsSnapshot: {
  scrollY: number;
  claimId: string;
  filters: ClaimFilters;
  sort: SortKey;
  restorePending: boolean;
} | null = null;

export function markLiveClaimsScrollRestore(claimId?: string): void {
  if (savedLiveClaimsSnapshot) {
    if (claimId && savedLiveClaimsSnapshot.claimId !== claimId) {
      savedLiveClaimsSnapshot.claimId = claimId;
      savedLiveClaimsSnapshot.scrollY = 0;
    }
    savedLiveClaimsSnapshot.restorePending = true;
  } else if (claimId) {
    savedLiveClaimsSnapshot = {
      scrollY: 0,
      claimId,
      filters: NO_FILTERS,
      sort: 'recent',
      restorePending: true,
    };
  }
}

export const LiveClaimsPage: React.FC<LiveClaimsPageProps> = ({
  incidents,
  currentIncident,
  setCurrentIncidentId,
  setPage,
  searchQuery = '',
}) => {
  const { td, tr } = useLanguage();
  const [filters, setFilters] = useState<ClaimFilters>(
    () => (savedLiveClaimsSnapshot?.restorePending ? savedLiveClaimsSnapshot.filters : NO_FILTERS),
  );
  const [sort, setSort] = useState<SortKey>(
    () => (savedLiveClaimsSnapshot?.restorePending ? savedLiveClaimsSnapshot.sort : 'recent'),
  );
  const setFilter = <K extends keyof ClaimFilters>(key: K, value: ClaimFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  // The header's search box is the one search; it joins the dropdown filters.
  const active = useMemo<ClaimFilters>(() => ({ ...filters, query: searchQuery }), [filters, searchQuery]);

  const filtered = useMemo(
    () => sortClaims(applyFilters(incidents, active), sort),
    [incidents, active, sort],
  );

  useEffect(() => {
    const snap = savedLiveClaimsSnapshot;
    if (!snap?.restorePending) return;
    const { scrollY, claimId } = snap;
    let settledTimer: number | null = null;

    const performRestore = () => {
      const el = claimId
        ? (document.querySelector(`[data-claim-id="${CSS.escape(claimId)}"]`) as HTMLElement | null)
        : null;

      if (scrollY > 0 && el) {
        window.scrollTo({ top: scrollY, behavior: 'instant' as ScrollBehavior });
        const rect = el.getBoundingClientRect();
        // Verify the inspected card is actually visible below the 68px navbar; otherwise center it
        if (rect.top < 68 || rect.bottom > window.innerHeight) {
          const targetTop = Math.max(0, window.scrollY + rect.top - 110);
          window.scrollTo({ top: targetTop, behavior: 'instant' as ScrollBehavior });
        }
      } else if (el) {
        const rect = el.getBoundingClientRect();
        const targetTop = Math.max(0, window.scrollY + rect.top - 110);
        window.scrollTo({ top: targetTop, behavior: 'instant' as ScrollBehavior });
      } else if (scrollY > 0) {
        window.scrollTo({ top: scrollY, behavior: 'instant' as ScrollBehavior });
      }
    };

    const raf = requestAnimationFrame(() => {
      performRestore();
      // Only consume restorePending once the post-transition restore runs (safe under React StrictMode)
      settledTimer = window.setTimeout(() => {
        performRestore();
        if (savedLiveClaimsSnapshot) {
          savedLiveClaimsSnapshot.restorePending = false;
        }
      }, 160);
    });

    return () => {
      cancelAnimationFrame(raf);
      if (settledTimer !== null) {
        window.clearTimeout(settledTimer);
      }
    };
  }, [filtered.length]);

  const openInvestigationForClaim = (claimId: string) => {
    const currentScroll =
      window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    savedLiveClaimsSnapshot = {
      scrollY: currentScroll,
      claimId,
      filters,
      sort,
      restorePending: false,
    };
    setCurrentIncidentId(claimId);
    setPage('investigation');
  };

  // Each row's counts reflect every OTHER active filter and the search, so a number
  // always matches what you would see after clicking it.
  const languageCounts = useMemo(() => facetCounts(incidents, active, 'language', claimLanguage), [incidents, active]);
  const domainCounts = useMemo(() => facetCounts(incidents, active, 'domain', claimDomain), [incidents, active]);
  const severityCounts = useMemo(() => facetCounts(incidents, active, 'severity', severityOf), [incidents, active]);
  const reviewCounts = useMemo(() => facetCounts(incidents, active, 'review', claimReview), [incidents, active]);
  const total = (m: Map<string, number>) => [...m.values()].reduce((a, n) => a + n, 0);
  const count = (m: Map<string, number>, key: string) => m.get(key) ?? 0;

  // Domains that exist in the data at all, so choosing one never makes its option vanish.
  const presentDomains = useMemo(() => new Set(incidents.map(claimDomain)), [incidents]);
  const filtering = hasActiveFilters(active);
  const clearAll = () => setFilters(NO_FILTERS);

  const selectClass = (isActive: boolean) =>
    `w-full appearance-none pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]/60 cursor-pointer ${
      isActive ? 'border-[var(--accent-primary)]/60' : 'border-[var(--border-subtle)]'
    }`;
  const field = (label: string, control: React.ReactNode) => (
    <label className="block min-w-0">
      <span className="block text-[10.5px] font-medium text-[var(--text-muted)] mb-1">{label}</span>
      <div className="relative">
        {control}
        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      </div>
    </label>
  );

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">{tr('Live Claims')}</h1>
        <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
          {tr('Real-time detected claims from multiple sources')}
        </p>
      </div>

      {/* Filters: language, domain, severity, status, sort. Search is the header's search box. */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-5 gap-3">
          {field(
            tr('Language'),
            <select
              value={filters.language}
              onChange={(e) => setFilter('language', e.target.value as ClaimFilters['language'])}
              aria-label="Filter by language"
              className={selectClass(filters.language !== 'all')}
            >
              <option value="all">{tr('All languages')} ({total(languageCounts)})</option>
              {LANGUAGES.slice(0, 11).map((l) => (
                <option key={l.code} value={l.code}>
                  {tr(l.label)} ({count(languageCounts, l.code)})
                </option>
              ))}
            </select>,
          )}
          {field(
            tr('Domain'),
            <select
              value={filters.domain}
              onChange={(e) => setFilter('domain', e.target.value as ClaimFilters['domain'])}
              aria-label="Filter by domain"
              className={selectClass(filters.domain !== 'all')}
            >
              <option value="all">{tr('All domains')} ({total(domainCounts)})</option>
              {DOMAIN_ORDER.filter((d) => presentDomains.has(d) || filters.domain === d).map((d) => (
                <option key={d} value={d}>
                  {td(d)} ({count(domainCounts, d)})
                </option>
              ))}
            </select>,
          )}
          {field(
            tr('Severity'),
            <select
              value={filters.severity}
              onChange={(e) => setFilter('severity', e.target.value as ClaimFilters['severity'])}
              aria-label="Filter by severity"
              className={selectClass(filters.severity !== 'all')}
            >
              <option value="all">{tr('All severities')} ({total(severityCounts)})</option>
              {SEVERITIES.map((sv) => (
                <option key={sv} value={sv}>
                  {tr(sv.charAt(0).toUpperCase() + sv.slice(1))} ({count(severityCounts, sv)})
                </option>
              ))}
            </select>,
          )}
          {field(
            tr('Status'),
            <select
              value={filters.review}
              onChange={(e) => setFilter('review', e.target.value as ClaimFilters['review'])}
              aria-label="Filter by status"
              className={selectClass(filters.review !== 'all')}
            >
              <option value="all">{tr('All statuses')} ({total(reviewCounts)})</option>
              {REVIEW_STATUSES.map((r) => (
                <option key={r} value={r}>
                  {tr(r)} ({count(reviewCounts, r)})
                </option>
              ))}
            </select>,
          )}
          {field(
            tr('Sort by'),
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sort claims"
              className={selectClass(sort !== 'recent')}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>{tr(o.label)}</option>
              ))}
            </select>,
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs text-[var(--text-muted)]" aria-live="polite">
            {tr('Showing')} <b className="text-[var(--page-fg)]">{filtered.length}</b> / {incidents.length} {tr('claims')}
          </p>
          {filtering && (
            <button
              type="button"
              onClick={clearAll}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] hover:border-[var(--accent-primary)]/55 cursor-pointer"
            >
              {tr('Clear all filters')}
            </button>
          )}
        </div>
      </div>

      {/* Stacked Claim Cards */}
      {filtered.length === 0 ? (
        <div className="premium-card p-10 text-center text-sm text-[var(--text-muted)] space-y-3">
          <p>
            {incidents.length === 0
              ? tr('No claims yet. Press Pull Live to fetch some.')
              : tr('No claims match your search or filters.')}
          </p>
          {incidents.length > 0 && filtering && (
            <button
              type="button"
              onClick={clearAll}
              className="px-3 py-2 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] hover:border-[var(--accent-primary)]/55 cursor-pointer"
            >
              {tr('Clear all filters')}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((claim) => {
            const sev = severityOf(claim);
            const isSelected = currentIncident?.id === claim.id;
            const sevBadge =
              sev === 'critical' || sev === 'high'
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/35'
                : sev === 'medium'
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/35'
                : 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border-[var(--accent-primary)]/35';

            const confRatio = ((claim.detector?.confidence ?? 0) / 100).toFixed(2);
            const detected = relativeTimeLabel(claim.pipelineStartedAt || claim.ingestion?.timestamp);

            return (
              <div
                key={claim.id}
                data-claim-id={claim.id}
                onClick={() => openInvestigationForClaim(claim.id)}
                className={`premium-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer ${severityTone(sev).leftStripe} ${
                  isSelected ? 'border-[var(--accent-primary)]/55' : ''
                }`}
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border capitalize shrink-0 ${sevBadge}`}
                      aria-label={`Severity ${sev}`}
                    >
                      {sev === 'critical' ? (
                        <ShieldAlert className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
                      ) : sev === 'high' ? (
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : sev === 'medium' ? (
                        <Info className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {tr(sev === 'critical' ? 'Critical' : sev)}
                    </span>
                    {isUnverified(claim) && (
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border border-slate-400/50 bg-slate-500/12 text-slate-700 dark:text-slate-300 shrink-0"
                        title={tr('No supporting evidence was retrieved, so the claim is left unverified.')}
                      >
                        <HelpCircle className="w-3 h-3" aria-hidden="true" />
                        {tr('Unverified')}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded border border-[var(--border-subtle)] text-[10.5px] font-medium text-[var(--text-muted)]">
                      {td((claim.category || 'other') as ClaimDomain)}
                    </span>
                    <LanguageBadge incident={claim} />

                    <h3 className="text-[15.5px] font-semibold text-[var(--page-fg)] leading-snug">
                      “{tr(claim.claimText)}”
                    </h3>
                  </div>

                  <OriginalPost incident={claim} />

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                    <span>
                      {tr('Source')}:{' '}
                      <strong className="font-medium text-[var(--page-fg)]">
                        {claim.ingestion?.platform ?? 'Feed'}
                      </strong>
                    </span>
                    <span>
                      {tr('Detected')}: <strong className="font-medium text-[var(--page-fg)]">{detected}</strong>
                    </span>
                    <span>
                      {tr('Confidence')}:{' '}
                      <strong className="font-mono-code font-medium text-[var(--page-fg)]">{confRatio}</strong>
                    </span>
                    <span>
                      {tr('Status')}: <strong className="font-medium text-[var(--page-fg)]">{tr(reviewLabel(claim))}</strong>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openInvestigationForClaim(claim.id);
                  }}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/55 text-xs font-semibold text-[var(--page-fg)] transition-colors cursor-pointer inline-flex items-center gap-1.5 shrink-0"
                >
                  <span>{tr('View')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
