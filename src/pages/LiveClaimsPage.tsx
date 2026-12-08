import React, { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import {
  DOMAIN_LABELS,
  IncidentClaim,
  MainAppPage,
} from '../types';
import { severityOf } from '../lib/ui';

interface LiveClaimsPageProps {
  incidents: IncidentClaim[];
  currentIncident?: IncidentClaim;
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
  searchQuery?: string;
}

type SevFilter = 'all' | 'high' | 'medium' | 'low';
type SortBy = 'newest' | 'severity' | 'confidence';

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

export const LiveClaimsPage: React.FC<LiveClaimsPageProps> = ({
  incidents,
  currentIncident,
  setCurrentIncidentId,
  setPage,
  searchQuery = '',
}) => {
  const [sevFilter, setSevFilter] = useState<SevFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortBy>('newest');

  const sources = useMemo(() => {
    const uniq = new Set<string>();
    for (const c of incidents) {
      if (c.ingestion?.platform) uniq.add(c.ingestion.platform);
    }
    return ['all', ...Array.from(uniq)];
  }, [incidents]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = incidents.filter((c) => {
      const sev = severityOf(c);
      if (sevFilter === 'high' && sev !== 'high' && sev !== 'critical') return false;
      if (sevFilter === 'medium' && sev !== 'medium') return false;
      if (sevFilter === 'low' && sev !== 'low') return false;
      if (sourceFilter !== 'all' && c.ingestion?.platform !== sourceFilter) return false;
      if (q) {
        const hit =
          c.claimText?.toLowerCase().includes(q) ||
          c.title?.toLowerCase().includes(q) ||
          c.id?.toLowerCase().includes(q) ||
          c.ingestion?.platform?.toLowerCase().includes(q) ||
          DOMAIN_LABELS[c.category]?.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    const sevRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
    return [...list].sort((a, b) => {
      if (sortBy === 'severity') {
        return (sevRank[severityOf(b)] ?? 0) - (sevRank[severityOf(a)] ?? 0);
      }
      if (sortBy === 'confidence') {
        return (b.detector?.confidence ?? 0) - (a.detector?.confidence ?? 0);
      }
      const ta = Date.parse(a.pipelineStartedAt || a.ingestion?.timestamp || '') || 0;
      const tb = Date.parse(b.pipelineStartedAt || b.ingestion?.timestamp || '') || 0;
      return tb - ta;
    });
  }, [incidents, sevFilter, sourceFilter, sortBy, searchQuery]);

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">Live Claims</h1>
        <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
          Real-time detected claims from multiple sources
        </p>
      </div>

      {/* Single Toolbar Row matching Reference Image 2 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'All Claims' },
              { id: 'high', label: 'High' },
              { id: 'medium', label: 'Medium' },
              { id: 'low', label: 'Low' },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setSevFilter(pill.id)}
              className={`filter-chip ${sevFilter === pill.id ? 'active' : ''}`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              aria-label="Filter by source"
              className="appearance-none pl-3 pr-8 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer"
            >
              {sources.map((src) => (
                <option key={src} value={src}>
                  Source: {src === 'all' ? 'All' : src}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="relative">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              aria-label="Sort claims"
              className="appearance-none pl-3 pr-8 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer"
            >
              <option value="newest">Sort: Newest</option>
              <option value="severity">Sort: Severity</option>
              <option value="confidence">Sort: Confidence</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Stacked Claim Cards */}
      {filtered.length === 0 ? (
        <div className="premium-card p-10 text-center text-sm text-[var(--text-muted)]">
          No claims match the active filters.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((claim) => {
            const sev = severityOf(claim);
            const isSelected = currentIncident?.id === claim.id;
            const sevBadge =
              sev === 'critical' || sev === 'high'
                ? 'bg-rose-500/15 text-rose-400 border-rose-500/35'
                : sev === 'medium'
                ? 'bg-amber-500/15 text-amber-400 border-amber-500/35'
                : 'bg-[#14E6B8]/15 text-[#14E6B8] border-[#14E6B8]/35';

            const confRatio = ((claim.detector?.confidence ?? 0) / 100).toFixed(2);
            const detected = relativeTimeLabel(
              claim.pipelineStartedAt || claim.ingestion?.timestamp,
            );

            return (
              <div
                key={claim.id}
                onClick={() => {
                  setCurrentIncidentId(claim.id);
                  setPage('investigation');
                }}
                className={`premium-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer ${
                  isSelected ? 'border-[#14E6B8]/55' : ''
                }`}
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border capitalize shrink-0 ${sevBadge}`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-current" />
                      {sev === 'critical' ? 'Critical' : sev}
                    </span>

                    <h3 className="text-[15.5px] font-semibold text-[var(--page-fg)] leading-snug">
                      “{claim.claimText}”
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                    <span>
                      Source:{' '}
                      <strong className="font-medium text-[var(--page-fg)]">
                        {claim.ingestion?.platform ?? 'Feed'}
                      </strong>
                    </span>
                    <span>
                      Detected:{' '}
                      <strong className="font-medium text-[var(--page-fg)]">{detected}</strong>
                    </span>
                    <span>
                      Confidence:{' '}
                      <strong className="font-mono-code font-medium text-[var(--page-fg)]">
                        {confRatio}
                      </strong>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentIncidentId(claim.id);
                    setPage('investigation');
                  }}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/55 text-xs font-semibold text-[var(--page-fg)] inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                >
                  <span>View</span>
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
