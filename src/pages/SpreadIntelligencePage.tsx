import React, { useMemo, useState } from 'react';
import { ChevronDown, Globe, Share2 } from 'lucide-react';
import { IncidentClaim, MainAppPage } from '../types';
import { claimRelativeAge, formatReach, severityOf } from '../lib/ui';
import { NetworkGraphVisualizer } from '../components/NetworkGraphVisualizer';
import { useLanguage } from '../context/LanguageContext';

interface SpreadIntelligencePageProps {
  currentIncident?: IncidentClaim;
  incidents?: IncidentClaim[];
  setCurrentIncidentId?: (id: string) => void;
  setPage?: (p: MainAppPage) => void;
}

const HUB_COORDS: Array<{ x: number; y: number; name: string }> = [
  { x: 135, y: 85, name: 'North America' },
  { x: 280, y: 78, name: 'Europe' },
  { x: 380, y: 112, name: 'South Asia' },
  { x: 170, y: 162, name: 'Latin America' },
  { x: 435, y: 155, name: 'APAC' },
];

export const SpreadIntelligencePage: React.FC<SpreadIntelligencePageProps> = ({
  currentIncident,
  incidents = [],
  setCurrentIncidentId,
  setPage,
}) => {
  const { tr } = useLanguage();
  const [mapMode, setMapMode] = useState<'hotspot' | 'graph'>('hotspot');
  const [hoverStep, setHoverStep] = useState<number | null>(null);

  const spread = currentIncident?.spread;
  const sev = severityOf(currentIncident);

  // Derive normalized propagation risk percentage honestly from real r0 or severity
  const riskPct = useMemo(() => {
    if (!currentIncident) return 0;
    const r0 = spread?.r0 ?? spread?.r0ViralFactor;
    if (typeof r0 === 'number' && r0 > 0) {
      return Math.min(98, Math.max(12, Math.round((r0 / 4.5) * 100)));
    }
    if (sev === 'critical') return 92;
    if (sev === 'high') return 78;
    if (sev === 'medium') return 52;
    return 24;
  }, [currentIncident, spread, sev]);

  const riskLabel = riskPct >= 70 ? 'High Risk' : riskPct >= 40 ? 'Medium Risk' : 'Low Risk';
  const riskColor = riskPct >= 70 ? '#EF4444' : riskPct >= 40 ? '#F59E0B' : '#14E6B8';

  // Gauge arc math (240 deg sweep from -210 deg to +30 deg)
  const r = 60;
  const circ = 2 * Math.PI * r;
  const arcLen = circ * (240 / 360);
  const fillLen = (riskPct / 100) * arcLen;

  // Projected trajectory points (0h -> 6h)
  const projPoints = useMemo(() => {
    const start = Math.max(100, spread?.currentReach ?? 1000);
    const endUncontained = Math.max(start, spread?.projected6hReachUncontained ?? start);
    const endContained = Math.max(start, spread?.projected6hReachContained ?? start);
    const steps = 7;
    const out: Array<{ hour: string; uncontained: number; contained: number }> = [];
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const easePow = Math.pow(t, 1.85);
      const u = Math.round(start + (endUncontained - start) * easePow);
      const c = Math.round(start + (endContained - start) * Math.pow(t, 0.8));
      out.push({ hour: `${i}h`, uncontained: u, contained: c });
    }
    return out;
  }, [spread]);

  // Dotted world map grid dots inside approximate continent silhouette boxes
  const mapDots = useMemo(() => {
    const dots: Array<{ x: number; y: number }> = [];
    const regions = [
      { x0: 65, x1: 165, y0: 45, y1: 115 }, // NA
      { x0: 135, x1: 195, y0: 125, y1: 195 }, // SA
      { x0: 245, x1: 325, y0: 45, y1: 95 }, // EU
      { x0: 255, x1: 325, y0: 100, y1: 175 }, // AF
      { x0: 330, x1: 465, y0: 48, y1: 130 }, // AS
      { x0: 410, x1: 470, y0: 145, y1: 185 }, // AU
    ];
    for (let gx = 45; gx <= 485; gx += 12) {
      for (let gy = 38; gy <= 198; gy += 12) {
        const hit = regions.some(
          (reg) => gx >= reg.x0 && gx <= reg.x1 && gy >= reg.y0 && gy <= reg.y1,
        );
        if (hit) dots.push({ x: gx, y: gy });
      }
    }
    return dots;
  }, []);

  if (!currentIncident) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            {tr('Spread Intelligence')}
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            {tr('Predict and analyze the propagation risk of claims')}
          </p>
        </div>
        <div className="premium-card p-10 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            {tr('Select a claim to compute propagation risk, reach curve, and key amplification factors.')}
          </p>
          {setPage && (
            <button
              type="button"
              onClick={() => setPage('live_claims')}
              className="px-4 py-2 rounded-lg bg-[#14E6B8] text-[#04211A] text-xs font-semibold cursor-pointer"
            >
              {tr('Browse Live Claims')}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Factor rows grounded in real spread.drivers & detector metrics
  const factorRows: Array<{ label: string; level: string; color: string }> =
    spread?.drivers && spread.drivers.length > 0
      ? spread.drivers.slice(0, 4).map((drv, idx) => {
          const lower = drv.toLowerCase();
          const isHigh = lower.includes('high') || lower.includes('bot') || lower.includes('spike') || idx === 0;
          const isMed = !isHigh && (lower.includes('moderate') || idx <= 2);
          return {
            label: drv,
            level: isHigh ? 'High' : isMed ? 'Moderate' : 'Low',
            color: isHigh ? 'text-rose-400' : isMed ? 'text-amber-400' : 'text-[#14E6B8]',
          };
        })
      : [
          {
            label: 'Reproduction Factor (R0)',
            level: `${(spread?.r0 ?? spread?.r0ViralFactor ?? 1.2).toFixed(1)}x`,
            color: riskPct >= 70 ? 'text-rose-400' : 'text-amber-400',
          },
          {
            label: 'Coordinated Amplification',
            level: `${currentIncident.origin?.coordinatedNetworkScore ?? 0}/100`,
            color:
              (currentIncident.origin?.coordinatedNetworkScore ?? 0) >= 60
                ? 'text-rose-400'
                : 'text-amber-400',
          },
          {
            label: 'Detection Confidence',
            level: `${currentIncident.detector?.confidence ?? 0}%`,
            color: 'text-[#14E6B8]',
          },
          {
            label: 'Containment Reduction',
            level: `-${spread?.reductionPercentage ?? 0}%`,
            color: 'text-[#14E6B8]',
          },
        ];

  // Chart dimensions for Projected Spread
  const cW = 560;
  const cH = 200;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = cW - padL - padR;
  const plotH = cH - padT - padB;
  const maxReach = Math.max(100, ...projPoints.map((p) => p.uncontained));

  const coords = projPoints.map((pt, idx) => {
    const x = padL + (idx / (projPoints.length - 1)) * plotW;
    const yU = padT + plotH - (pt.uncontained / maxReach) * plotH;
    const yC = padT + plotH - (pt.contained / maxReach) * plotH;
    return { ...pt, x, yU, yC };
  });

  const lineUncontained = coords
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yU.toFixed(1)}`)
    .join(' ');
  const areaUncontained = `${lineUncontained} L ${coords[coords.length - 1].x.toFixed(1)} ${(
    padT + plotH
  ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  const lineContained = coords
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yC.toFixed(1)}`)
    .join(' ');

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            {tr('Spread Intelligence')}
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            {tr('Predict and analyze the propagation risk of claims')}
          </p>
        </div>

        {incidents.length > 1 && setCurrentIncidentId && (
          <div className="relative">
            <select
              value={currentIncident.id}
              onChange={(e) => setCurrentIncidentId(e.target.value)}
              aria-label="Select claim for spread modeling"
              className="appearance-none max-w-[320px] pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer truncate"
            >
              {incidents.map((c) => (
                <option key={c.id} value={c.id}>
                  {claimRelativeAge(c)} · {tr(c.claimText).slice(0, 52)}...
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        )}
      </div>

      {/* Top Row: Propagation Risk Gauge + Global Spread Map / Cascade Graph */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Top-Left: Circular Propagation Risk Gauge + Reach stats */}
        <div className="lg:col-span-4 premium-card p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col items-center">
            <div className="text-[14px] font-semibold text-[var(--page-fg)] mb-2">
              {tr('Propagation Risk')}
            </div>
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg viewBox="0 0 150 150" className="w-full h-full">
                <defs>
                  <linearGradient id="riskArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#14E6B8" />
                    <stop offset="55%" stopColor="#F59E0B" />
                    <stop offset="100%" stopColor="#EF4444" />
                  </linearGradient>
                </defs>
                {/* Background track */}
                <circle
                  cx="75"
                  cy="75"
                  r={r}
                  fill="none"
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${arcLen} ${circ}`}
                  transform="rotate(150 75 75)"
                />
                {/* Filled value arc */}
                <circle
                  cx="75"
                  cy="75"
                  r={r}
                  fill="none"
                  stroke="url(#riskArcGrad)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${fillLen} ${circ}`}
                  transform="rotate(150 75 75)"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pt-1">
                <div className="text-[30px] font-bold text-[var(--page-fg)] leading-none tabular-nums">
                  {riskPct}%
                </div>
                <div
                  className="text-[12px] font-semibold mt-1"
                  style={{ color: riskColor }}
                >
                  {tr(riskLabel)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[var(--border-subtle)]">
            <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">
                {tr('Predicted Reach')}
              </div>
              <div className="text-[22px] font-bold tracking-tight text-[var(--page-fg)] leading-tight tabular-nums mt-0.5">
                ~ {formatReach(spread?.projected6hReachUncontained)}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">({tr('Next 6 hrs')})</div>
            </div>

            <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">
                {tr('Current Spread')}
              </div>
              <div className="text-[22px] font-bold tracking-tight text-[#14E6B8] leading-tight tabular-nums mt-0.5">
                ~ {formatReach(spread?.currentReach)}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">{tr('Observed est.')}</div>
            </div>
          </div>
        </div>

        {/* Top-Right: Dotted Global Hotspot Map / Network Cascade Toggle */}
        <div className="lg:col-span-8 premium-card p-4 relative overflow-hidden min-h-[300px] flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 relative z-10">
            <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
              {mapMode === 'hotspot'
                ? `Regional Propagation Vectors · Cluster: ${
                    currentIncident.origin?.patientZero?.geographicCluster ?? 'Global Feed'
                  }`
                : 'SEIR Cascade Graph'}
            </div>
            <div className="inline-flex rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-0.5">
              <button
                type="button"
                onClick={() => setMapMode('hotspot')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  mapMode === 'hotspot'
                    ? 'bg-[#14E6B8] text-[#04211A] font-semibold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Globe className="w-3 h-3" />
                <span>Hotspot Map</span>
              </button>
              <button
                type="button"
                onClick={() => setMapMode('graph')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  mapMode === 'graph'
                    ? 'bg-[#14E6B8] text-[#04211A] font-semibold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Share2 className="w-3 h-3" />
                <span>Cascade Graph</span>
              </button>
            </div>
          </div>

          {mapMode === 'hotspot' ? (
            <div className="flex-1 flex items-center justify-center relative">
              <svg viewBox="0 0 530 220" className="w-full h-[235px]">
                {/* World dot matrix */}
                {mapDots.map((d, idx) => (
                  <circle
                    key={idx}
                    cx={d.x}
                    cy={d.y}
                    r="1.9"
                    fill="#38BDF8"
                    fillOpacity="0.22"
                  />
                ))}

                {/* Propagation curves from primary epicenter */}
                {HUB_COORDS.filter((h) => h.name !== 'Europe').map((hub, idx) => {
                  const mx = (280 + hub.x) / 2;
                  const my = Math.min(280, hub.y) * 0.25 + 15;
                  const targetCommunities = spread?.vulnerableCommunities ?? [];
                  const label = targetCommunities[idx]?.name ?? hub.name;
                  return (
                    <g key={hub.name}>
                      <path
                        d={`M 280 78 Q ${mx} ${my} ${hub.x} ${hub.y}`}
                        fill="none"
                        stroke="#EF4444"
                        strokeOpacity="0.55"
                        strokeWidth="1.4"
                        strokeDasharray="3 3"
                      />
                      <circle cx={hub.x} cy={hub.y} r="4.5" fill="#14E6B8" />
                      <circle
                        cx={hub.x}
                        cy={hub.y}
                        r="9"
                        fill="none"
                        stroke="#14E6B8"
                        strokeOpacity="0.35"
                      />
                      <text
                        x={hub.x}
                        y={hub.y + 18}
                        textAnchor="middle"
                        fill="#8CA4B5"
                        fontSize="9.5"
                      >
                        {label.slice(0, 18)}
                      </text>
                    </g>
                  );
                })}

                {/* Primary origin hotspot */}
                <circle cx="280" cy="78" r="18" fill="#EF4444" fillOpacity="0.22" />
                <circle cx="280" cy="78" r="7" fill="#EF4444" stroke="#FCA5A5" strokeWidth="1.5" />
                <text x="280" y="62" textAnchor="middle" fill="#F0F6FA" fontSize="10" fontWeight="600">
                  Origin ({currentIncident.origin?.patientZero?.platform ?? 'Seed'})
                </text>
              </svg>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-center">
              <NetworkGraphVisualizer incident={currentIncident} compact />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Projected Spread Chart + Key Factors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Bottom-Left: Projected Spread Area Chart */}
        <div className="lg:col-span-8 premium-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)]">
              {tr('Projected Spread (Next 6 Hours)')}
            </h2>
            <div className="flex items-center gap-4 text-[11.5px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-[#38BDF8] inline-block" />
                {tr('Uncontained')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-[#14E6B8] inline-block border-b border-dashed" />
                {tr('Contained')} (-{spread?.reductionPercentage ?? 0}%)
              </span>
            </div>
          </div>

          <svg viewBox={`0 0 ${cW} ${cH}`} className="w-full h-[200px] overflow-visible">
            <defs>
              <linearGradient id="spreadProjArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
              const y = padT + plotH - frac * plotH;
              const val = Math.round(maxReach * frac);
              return (
                <g key={idx}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={cW - padR}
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
                    {formatReach(val)}
                  </text>
                </g>
              );
            })}

            <path d={areaUncontained} fill="url(#spreadProjArea)" />
            <path
              d={lineContained}
              fill="none"
              stroke="#14E6B8"
              strokeWidth="1.8"
              strokeDasharray="4 4"
            />
            <path
              d={lineUncontained}
              fill="none"
              stroke="#38BDF8"
              strokeWidth="2.4"
              strokeLinecap="round"
            />

            {coords.map((pt, idx) => (
              <g
                key={pt.hour}
                onMouseEnter={() => setHoverStep(idx)}
                onMouseLeave={() => setHoverStep(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={pt.x}
                  cy={pt.yU}
                  r={hoverStep === idx ? 5 : 3.5}
                  fill="#F0F6FA"
                  stroke="#38BDF8"
                  strokeWidth="2"
                />
                <text x={pt.x} y={cH - 8} textAnchor="middle" fill="#8CA4B5" fontSize="10.5">
                  {pt.hour}
                </text>
              </g>
            ))}

            {hoverStep !== null && coords[hoverStep] && (
              <g
                transform={`translate(${Math.min(
                  cW - 125,
                  Math.max(padL, coords[hoverStep].x - 55),
                )}, ${Math.max(4, coords[hoverStep].yU - 42)})`}
                className="pointer-events-none"
              >
                <rect
                  width="116"
                  height="34"
                  rx="7"
                  fill="#0C1E2A"
                  stroke="rgba(56,189,248,0.45)"
                />
                <text x="10" y="14" fill="#8CA4B5" fontSize="9.5">
                  {coords[hoverStep].hour} Forecast
                </text>
                <text x="10" y="27" fill="#F0F6FA" fontSize="10.5" fontWeight="600">
                  {formatReach(coords[hoverStep].uncontained)} reach
                </text>
              </g>
            )}
          </svg>
        </div>

        {/* Bottom-Right: Key Factors */}
        <div className="lg:col-span-4 premium-card p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)] mb-4">
              {tr('Key Factors')}
            </h2>

            <div className="space-y-3.5">
              {factorRows.map((row, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)] last:border-b-0"
                >
                  <span className="text-[13px] text-[var(--text-muted)] line-clamp-2">
                    {tr(row.label)}
                  </span>
                  <span className={`text-[12.5px] font-semibold shrink-0 flex items-center gap-1.5 ${row.color}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {tr(row.level)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
            {tr('Containment drops 6h spread by')}{' '}
            <strong className="text-[#14E6B8] font-mono-code">
              {spread?.reductionPercentage ?? 0}%
            </strong>
            .
          </div>
        </div>
      </div>
    </div>
  );
};
