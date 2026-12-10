import React, { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { IncidentClaim, MainAppPage, SystemMetrics } from '../types';
import { CountUp } from '../components/ui/CountUp';
import { severityOf } from '../lib/ui';
import { LanguageBadge } from '../components/LanguageBadge';
import { useLanguage } from '../context/LanguageContext';

interface DashboardPageProps {
  incidents: IncidentClaim[];
  currentIncident?: IncidentClaim;
  metrics: SystemMetrics;
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
  searchQuery?: string;
}

type TimeRange = '24h' | '7d' | '30d';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DashboardPage: React.FC<DashboardPageProps> = ({
  incidents,
  metrics,
  setCurrentIncidentId,
  setPage,
  searchQuery = '',
}) => {
  const { tr } = useLanguage();
  const [range, setRange] = useState<TimeRange>('7d');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [isDraggingPoint, setIsDraggingPoint] = useState(false);

  const filteredIncidents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return incidents;
    return incidents.filter(
      (c) =>
        c.claimText?.toLowerCase().includes(q) ||
        c.title?.toLowerCase().includes(q) ||
        c.id?.toLowerCase().includes(q) ||
        c.ingestion?.platform?.toLowerCase().includes(q) ||
        c.category?.toLowerCase().includes(q),
    );
  }, [incidents, searchQuery]);

  // KPI computations strictly grounded in real state
  const totalClaims = filteredIncidents.length;
  const flaggedHigh = filteredIncidents.filter((c) => {
    const sev = severityOf(c);
    return sev === 'high' || sev === 'critical';
  }).length;
  const underReview = filteredIncidents.filter(
    (c) => !c.humanReview || c.humanReview.status === 'pending',
  ).length;
  const correctionsPublished = filteredIncidents.filter(
    (c) => c.currentStage === 'dispatched' || c.humanReview?.status === 'approved',
  ).length;

  // Severity distribution
  const severityCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const c of filteredIncidents) {
      const s = severityOf(c);
      if (s === 'critical' || s === 'high') high += 1;
      else if (s === 'medium') medium += 1;
      else low += 1;
    }
    const sum = high + medium + low;
    const pct = (v: number) => (sum > 0 ? Math.round((v / sum) * 100) : 0);
    return {
      high,
      medium,
      low,
      sum,
      highPct: pct(high),
      mediumPct: pct(medium),
      lowPct: pct(low),
    };
  }, [filteredIncidents]);

  // Bucket claims across real timestamps for Claim Trend chart
  const trendBuckets = useMemo(() => {
    const now = Date.now();
    const bucketCount = range === '24h' ? 8 : range === '7d' ? 7 : 10;
    const spanMs =
      range === '24h'
        ? 3 * 3600 * 1000
        : range === '7d'
        ? 24 * 3600 * 1000
        : 3 * 24 * 3600 * 1000;

    const buckets: Array<{ label: string; fullLabel: string; count: number }> = [];
    for (let i = bucketCount - 1; i >= 0; i--) {
      const end = now - i * spanMs;
      const start = end - spanMs;
      const d = new Date(end);
      const label =
        range === '24h'
          ? `${String(d.getHours()).padStart(2, '0')}h`
          : range === '7d'
          ? DAY_NAMES[d.getDay()]
          : `${d.getMonth() + 1}/${d.getDate()}`;
      const fullLabel = d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      });

      const count = filteredIncidents.filter((inc) => {
        const tsRaw = inc.pipelineStartedAt || inc.ingestion?.timestamp;
        if (!tsRaw) return i === 0;
        const ts = Date.parse(tsRaw);
        if (Number.isNaN(ts)) return i === 0;
        if (i === bucketCount - 1 && ts < start) return true; // oldest overflow
        return ts >= start && ts <= end;
      }).length;

      buckets.push({ label, fullLabel, count });
    }
    return buckets;
  }, [filteredIncidents, range]);

  // SVG chart geometry (viewBox 560 x 210)
  const chartW = 560;
  const chartH = 210;
  const padL = 36;
  const padR = 16;
  const padT = 20;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const maxVal = Math.max(4, ...trendBuckets.map((b) => b.count));

  const points = trendBuckets.map((b, idx) => {
    const x =
      trendBuckets.length > 1
        ? padL + (idx / (trendBuckets.length - 1)) * plotW
        : padL + plotW / 2;
    const y = padT + plotH - (b.count / maxVal) * plotH;
    return { x, y, ...b };
  });

  const smoothLinePath = useMemo(() => {
    if (points.length === 0) return '';
    if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
    let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const cx = (p0.x + p1.x) / 2;
      d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(
        1,
      )}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    return d;
  }, [points]);

  const areaPath =
    points.length > 0
      ? `${smoothLinePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(
          1,
        )} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  // Donut stroke arcs (r = 58, circumference ~ 364.4)
  const radius = 58;
  const circ = 2 * Math.PI * radius;
  const donutTotal = severityCounts.sum;
  const highLen = donutTotal > 0 ? (severityCounts.high / donutTotal) * circ : 0;
  const medLen = donutTotal > 0 ? (severityCounts.medium / donutTotal) * circ : 0;
  const lowLen = donutTotal > 0 ? (severityCounts.low / donutTotal) * circ : 0;

  const yTicks = [0, Math.round(maxVal * 0.25), Math.round(maxVal * 0.5), Math.round(maxVal * 0.75), maxVal];
  const activeIdx =
    hoveredIdx !== null
      ? hoveredIdx
      : selectedIdx !== null && selectedIdx < points.length
      ? selectedIdx
      : points.length > 0
      ? points.length - 1
      : 0;
  const activePoint = points.length > 0 ? points[activeIdx] : null;

  const snapIdxFromPointer = (clientX: number, svgEl: SVGSVGElement): number => {
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || points.length <= 1) return 0;
    const svgX = ((clientX - rect.left) / rect.width) * chartW;
    const clampedPlotX = Math.max(0, Math.min(plotW, svgX - padL));
    return Math.max(
      0,
      Math.min(points.length - 1, Math.round((clampedPlotX / plotW) * (points.length - 1))),
    );
  };

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">{tr('Dashboard')}</h1>
        <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
          {tr('Real-time overview of misinformation activity')}
        </p>
      </div>

      {/* 4 KPI Cards Row matching Reference Image 2 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setPage('live_claims')}
          className="kpi-card text-left cursor-pointer"
        >
          <div className="text-[30px] font-bold tracking-tight text-[var(--page-fg)] leading-none tabular-nums">
            <CountUp value={totalClaims} />
          </div>
          <div className="text-[13px] font-medium text-[var(--text-muted)] mt-2.5">{tr('Total Claims')}</div>
          <div className="text-[12px] font-medium text-[#14E6B8] mt-1">
            {metrics.indexedFactCheckCount} {tr('indexed fact-checks')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setPage('live_claims')}
          className="kpi-card text-left cursor-pointer"
        >
          <div className="text-[30px] font-bold tracking-tight text-[var(--page-fg)] leading-none tabular-nums">
            <CountUp value={flaggedHigh} />
          </div>
          <div className="text-[13px] font-medium text-[var(--text-muted)] mt-2.5">
            {tr('Flagged (High)')}
          </div>
          <div className="text-[12px] font-medium text-rose-400 mt-1">
            {totalClaims > 0
              ? `${Math.round((flaggedHigh / totalClaims) * 100)}% ${tr('of active signals')}`
              : tr('No high-risk signals')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setPage('evidence_review')}
          className="kpi-card text-left cursor-pointer"
        >
          <div className="text-[30px] font-bold tracking-tight text-[var(--page-fg)] leading-none tabular-nums">
            <CountUp value={underReview} />
          </div>
          <div className="text-[13px] font-medium text-[var(--text-muted)] mt-2.5">{tr('Under Review')}</div>
          <div className="text-[12px] font-medium text-amber-400 mt-1">
            {tr('Awaiting operator gate')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setPage('counter_narrative')}
          className="kpi-card text-left cursor-pointer"
        >
          <div className="text-[30px] font-bold tracking-tight text-[var(--page-fg)] leading-none tabular-nums">
            <CountUp value={correctionsPublished} />
          </div>
          <div className="text-[13px] font-medium text-[var(--text-muted)] mt-2.5">
            {tr('Corrections Published')}
          </div>
          <div className="text-[12px] font-medium text-[#14E6B8] mt-1">
            {tr('Evidence-grounded outputs')}
          </div>
        </button>
      </div>

      {/* Charts Row: Claim Trend + Severity Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Claim Trend Line/Area Chart */}
        <div className="lg:col-span-7 premium-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)]">
              {range === '24h'
                ? tr('Claim Trend (Last 24 Hours)')
                : range === '7d'
                ? tr('Claim Trend (Last 7 Days)')
                : tr('Claim Trend (Last 30 Days)')}
            </h2>

            <div className="relative">
              <select
                value={range}
                onChange={(e) => {
                  setRange(e.target.value as TimeRange);
                  setSelectedIdx(null);
                  setHoveredIdx(null);
                }}
                aria-label="Trend timeframe"
                className="appearance-none pl-3 pr-8 py-1.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer"
              >
                <option value="24h">{tr('Last 24 Hours')}</option>
                <option value="7d">{tr('Last 7 Days')}</option>
                <option value="30d">{tr('Last 30 Days')}</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          <div className="relative w-full tl-chart-surface">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full h-[220px] overflow-visible touch-none select-none cursor-crosshair"
              onPointerDown={(e) => {
                const idx = snapIdxFromPointer(e.clientX, e.currentTarget);
                setIsDraggingPoint(true);
                setSelectedIdx(idx);
                setHoveredIdx(idx);
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {}
              }}
              onPointerMove={(e) => {
                const idx = snapIdxFromPointer(e.clientX, e.currentTarget);
                setHoveredIdx(idx);
                if (isDraggingPoint) {
                  setSelectedIdx(idx);
                }
              }}
              onPointerUp={(e) => {
                setIsDraggingPoint(false);
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {}
              }}
              onPointerLeave={() => {
                setIsDraggingPoint(false);
                setHoveredIdx(null);
              }}
            >
              <defs>
                <linearGradient id="dashTrendArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#14E6B8" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="#14E6B8" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Horizontal Grid + Y Ticks */}
              {yTicks.map((tick, idx) => {
                const y = padT + plotH - (tick / maxVal) * plotH;
                return (
                  <g key={`${tick}-${idx}`}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={chartW - padR}
                      y2={y}
                      stroke="rgba(148,163,184,0.13)"
                      strokeDasharray={idx === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fill="#7D96A8"
                      fontSize="10"
                      className="font-mono-code"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* Area + Glow Line */}
              {areaPath && <path d={areaPath} fill="url(#dashTrendArea)" />}
              {smoothLinePath && (
                <path
                  d={smoothLinePath}
                  fill="none"
                  stroke="#14E6B8"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              )}

              {/* Vertices + X Labels */}
              {points.map((pt, idx) => {
                const isSelected = activePoint !== null && activeIdx === idx;
                return (
                  <g
                    key={idx}
                    onClick={() => setSelectedIdx(idx)}
                    className="cursor-pointer"
                  >
                    {isSelected && (
                      <>
                        <line
                          x1={pt.x}
                          y1={padT}
                          x2={pt.x}
                          y2={padT + plotH}
                          stroke="rgba(20,230,184,0.4)"
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={10}
                          fill="rgba(20,230,184,0.16)"
                        />
                      </>
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={14}
                      fill="transparent"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 5.5 : 3.8}
                      fill={isSelected ? '#14E6B8' : '#F0F6FA'}
                      stroke="#14E6B8"
                      strokeWidth="2.5"
                    />
                    <text
                      x={pt.x}
                      y={chartH - 8}
                      textAnchor="middle"
                      fill={isSelected ? '#14E6B8' : '#8CA4B5'}
                      fontWeight={isSelected ? '700' : '400'}
                      fontSize="10.5"
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}

              {/* Tooltip Callout */}
              {activePoint && (
                <g
                  transform={`translate(${Math.min(
                    chartW - 116,
                    Math.max(padL, activePoint.x - 48),
                  )}, ${Math.max(4, activePoint.y - 46)})`}
                  className="pointer-events-none"
                >
                  <rect
                    width="104"
                    height="36"
                    rx="7"
                    fill="#0C1E2A"
                    stroke="rgba(20,230,184,0.5)"
                  />
                  <text x="10" y="15" fill="#8CA4B5" fontSize="9.5">
                    {activePoint.label} ({activePoint.fullLabel})
                  </text>
                  <text x="10" y="29" fill="#F0F6FA" fontSize="11" fontWeight="600">
                    {activePoint.count} {tr('Claims')}
                  </text>
                </g>
              )}
            </svg>

            {/* Adjustable Day/Point Scrubber */}
            {points.length > 1 && activePoint && (
              <div className="mt-2 pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3">
                <span className="text-[11px] font-medium text-[var(--text-muted)] shrink-0">
                  {tr('Adjust point')}:
                </span>
                <input
                  type="range"
                  min={0}
                  max={points.length - 1}
                  step={1}
                  value={activeIdx}
                  onChange={(e) => {
                    const nextIdx = Number(e.target.value);
                    setSelectedIdx(nextIdx);
                    setHoveredIdx(null);
                  }}
                  aria-label="Select trend day point"
                  className="flex-1 min-w-[120px] h-1.5 rounded-lg appearance-none bg-[var(--bg-sunken)] accent-[#14E6B8] cursor-pointer"
                />
                <span className="text-[11.5px] font-mono-code font-semibold text-[#14E6B8] shrink-0 sm:min-w-[125px] text-right">
                  {activePoint.fullLabel}: {activePoint.count}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Claim Severity Distribution Donut */}
        <div className="lg:col-span-5 premium-card p-5 flex flex-col justify-between">
          <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)]">
            {tr('Claim Severity Distribution')}
          </h2>

          <div className="flex flex-col sm:flex-row items-center justify-around gap-6 my-auto py-4 tl-chart-surface">
            <div className="relative w-44 h-44 flex items-center justify-center shrink-0">
              <svg
                viewBox="0 0 160 160"
                className="w-full h-full block"
                style={{ transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }}
              >
                <circle
                  cx="80"
                  cy="80"
                  r={radius}
                  fill="none"
                  stroke="rgba(148,163,184,0.12)"
                  strokeWidth="18"
                />
                {donutTotal > 0 && (
                  <>
                    <circle
                      cx="80"
                      cy="80"
                      r={radius}
                      fill="none"
                      stroke="#EF4444"
                      strokeWidth="18"
                      strokeDasharray={`${highLen} ${circ}`}
                      strokeDashoffset={0}
                    />
                    <circle
                      cx="80"
                      cy="80"
                      r={radius}
                      fill="none"
                      stroke="#F59E0B"
                      strokeWidth="18"
                      strokeDasharray={`${medLen} ${circ}`}
                      strokeDashoffset={-highLen}
                    />
                    <circle
                      cx="80"
                      cy="80"
                      r={radius}
                      fill="none"
                      stroke="#14E6B8"
                      strokeWidth="18"
                      strokeDasharray={`${lowLen} ${circ}`}
                      strokeDashoffset={-(highLen + medLen)}
                    />
                  </>
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <div className="text-[26px] font-bold tracking-tight text-[var(--page-fg)] leading-none tabular-nums">
                  {totalClaims}
                </div>
                <div className="text-[12px] text-[var(--text-muted)] mt-1">{tr('Claims')}</div>
              </div>
            </div>

            <div className="space-y-3.5 text-[13px]">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] shrink-0" />
                <span className="text-[var(--page-fg)] font-medium">
                  {tr('High')} ({severityCounts.highPct}%)
                </span>
                <span className="text-xs font-mono-code text-[var(--text-muted)]">
                  · {severityCounts.high}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] shrink-0" />
                <span className="text-[var(--page-fg)] font-medium">
                  {tr('Medium')} ({severityCounts.mediumPct}%)
                </span>
                <span className="text-xs font-mono-code text-[var(--text-muted)]">
                  · {severityCounts.medium}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#14E6B8] shrink-0" />
                <span className="text-[var(--page-fg)] font-medium">
                  {tr('Low')} ({severityCounts.lowPct}%)
                </span>
                <span className="text-xs font-mono-code text-[var(--text-muted)]">
                  · {severityCounts.low}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Compact Recent Signals Table */}
      <div className="premium-card p-5">
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-[15px] font-semibold text-[var(--page-fg)]">{tr('Recent Live Claims')}</h2>
          <button
            type="button"
            onClick={() => setPage('live_claims')}
            className="text-xs font-medium text-[#14E6B8] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{tr('View all')} ({filteredIncidents.length})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {filteredIncidents.length === 0 ? (
          <div className="py-8 text-center text-sm text-[var(--text-muted)]">
            {searchQuery
              ? `${tr('No claims matching')} “${searchQuery}”.`
              : tr('No claims ingested yet. Click Pull Live or Submit Claim to start.')}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {filteredIncidents.slice(0, 5).map((claim) => {
              const sev = severityOf(claim);
              const badgeColor =
                sev === 'critical' || sev === 'high'
                  ? 'text-rose-400 bg-rose-500/12 border-rose-500/30'
                  : sev === 'medium'
                  ? 'text-amber-400 bg-amber-500/12 border-amber-500/30'
                  : 'text-[#14E6B8] bg-[#14E6B8]/12 border-[#14E6B8]/30';
              return (
                <div
                  key={claim.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 capitalize ${badgeColor}`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-current" />
                      {tr(sev)}
                    </span>
                    <LanguageBadge incident={claim} />
                    <span className="text-[13.5px] text-[var(--page-fg)] font-medium truncate">
                      “{tr(claim.claimText)}”
                    </span>
                  </div>
                  <div className="flex items-center gap-4 shrink-0 text-xs text-[var(--text-muted)]">
                    <span className="font-mono-code">
                      {claim.ingestion?.platform ?? 'Feed'} ·{' '}
                      {((claim.detector?.confidence ?? 0) / 100).toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentIncidentId(claim.id);
                        setPage('investigation');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/50 text-xs font-medium text-[var(--page-fg)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{tr('View')}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
