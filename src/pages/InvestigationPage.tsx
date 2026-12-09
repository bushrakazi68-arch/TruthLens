import React, { useMemo, useState } from 'react';
import {
  Radio,
  Play,
  Share2,
  Newspaper,
  MessageSquare,
  Globe,
  ExternalLink,
  ChevronDown,
} from 'lucide-react';
import { IncidentClaim, MainAppPage } from '../types';
import { severityOf } from '../lib/ui';
import { OriginalPost } from '../components/LanguageBadge';

interface InvestigationPageProps {
  currentIncident?: IncidentClaim;
  incidents?: IncidentClaim[];
  setCurrentIncidentId?: (id: string) => void;
  setPage?: (p: MainAppPage) => void;
}

interface SatelliteNode {
  id: string;
  label: string;
  sublabel: string;
  platform: string;
  ring: string;
  bg: string;
  url?: string;
}

function formatObservedTime(raw?: string): string {
  if (!raw) return 'Not recorded';
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return raw;
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function platformVisual(platform: string, isOrigin: boolean) {
  const p = platform.toLowerCase();
  if (isOrigin) {
    return {
      ring: '#14E6B8',
      bg: 'rgba(20, 230, 184, 0.14)',
      icon: Radio,
    };
  }
  if (p.includes('youtube') || p.includes('video') || p.includes('tiktok')) {
    return {
      ring: '#EC4899',
      bg: 'rgba(236, 72, 153, 0.14)',
      icon: Play,
    };
  }
  if (p.includes('x') || p.includes('twitter')) {
    return {
      ring: '#60A5FA',
      bg: 'rgba(96, 165, 250, 0.14)',
      icon: Share2,
    };
  }
  if (p.includes('reddit') || p.includes('telegram') || p.includes('whatsapp')) {
    return {
      ring: '#F59E0B',
      bg: 'rgba(245, 158, 11, 0.14)',
      icon: MessageSquare,
    };
  }
  if (p.includes('news') || p.includes('rss') || p.includes('gdelt')) {
    return {
      ring: '#38BDF8',
      bg: 'rgba(56, 189, 248, 0.14)',
      icon: Newspaper,
    };
  }
  return {
    ring: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.14)',
    icon: Globe,
  };
}

export const InvestigationPage: React.FC<InvestigationPageProps> = ({
  currentIncident,
  incidents = [],
  setCurrentIncidentId,
  setPage,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const origin = currentIncident?.origin;
  const sev = severityOf(currentIncident);

  // Build deduplicated satellite source nodes strictly from real origin.timeline + hops
  const satellites = useMemo<SatelliteNode[]>(() => {
    if (!currentIncident) return [];
    const seen = new Map<string, SatelliteNode>();
    const timeline = origin?.timeline ?? [];

    timeline.forEach((item, idx) => {
      const key = `${item.outlet}-${item.platform}`;
      if (!seen.has(key)) {
        const vis = platformVisual(item.platform, idx === 0);
        seen.set(key, {
          id: `tl-${idx}`,
          label: item.outlet || item.platform,
          sublabel: idx === 0 ? 'Original Post' : item.platform,
          platform: item.platform,
          ring: vis.ring,
          bg: vis.bg,
          url: item.url,
        });
      }
    });

    if (seen.size === 0 && origin) {
      const pz = origin.patientZero;
      const pzVis = platformVisual(pz.platform, true);
      seen.set('pz', {
        id: 'pz',
        label: pz.username ? `@${pz.username.replace(/^@/, '')}` : pz.platform,
        sublabel: 'Original Post',
        platform: pz.platform,
        ring: pzVis.ring,
        bg: pzVis.bg,
      });

      (origin.hops ?? []).forEach((hop, idx) => {
        const key = `${hop.platform}-${hop.targetNode}`;
        if (!seen.has(key) && seen.size < 6) {
          const vis = platformVisual(hop.platform, false);
          seen.set(key, {
            id: hop.id || `hop-${idx}`,
            label: hop.targetNode || hop.platform,
            sublabel: `${hop.platform} · +${Math.round(hop.delaySeconds / 60)}m`,
            platform: hop.platform,
            ring: vis.ring,
            bg: vis.bg,
          });
        }
      });
    }

    return Array.from(seen.values()).slice(0, 6);
  }, [currentIncident, origin]);

  // Build vertical timeline strictly from real sightings & hops
  const timelineItems = useMemo(() => {
    if (!currentIncident) return [];
    if (origin?.timeline && origin.timeline.length > 0) {
      return origin.timeline.map((item, idx) => ({
        time: formatObservedTime(item.timestamp),
        text: idx === 0 ? `First observed (${item.outlet || item.platform})` : `Seen on ${item.outlet || item.platform}`,
        platform: item.platform,
        url: item.url,
      }));
    }
    const items: Array<{ time: string; text: string; platform: string; url?: string }> = [];
    if (origin?.patientZero) {
      items.push({
        time: formatObservedTime(origin.patientZero.firstSeenTimestamp),
        text: `First observed (${origin.patientZero.platform})`,
        platform: origin.patientZero.platform,
      });
    }
    (origin?.hops ?? []).forEach((h) => {
      items.push({
        time: `+${Math.max(1, Math.round(h.delaySeconds / 60))} min`,
        text: `Spread to ${h.platform} (${h.targetNode})`,
        platform: h.platform,
      });
    });
    if (items.length === 0) {
      items.push({
        time: formatObservedTime(currentIncident.pipelineStartedAt || currentIncident.ingestion?.timestamp),
        text: `Ingested via ${currentIncident.ingestion?.platform ?? 'Live Feed'}`,
        platform: currentIncident.ingestion?.platform ?? 'Feed',
      });
    }
    return items;
  }, [currentIncident, origin]);

  if (!currentIncident) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            Investigation
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            Trace the origin and evolution of a claim across sources
          </p>
        </div>
        <div className="premium-card p-10 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            No claim selected yet. Pick one from Live Claims or ingest a signal to inspect its provenance graph.
          </p>
          {setPage && (
            <button
              type="button"
              onClick={() => setPage('live_claims')}
              className="px-4 py-2 rounded-lg bg-[#14E6B8] text-[#04211A] text-xs font-semibold cursor-pointer"
            >
              Browse Live Claims
            </button>
          )}
        </div>
      </div>
    );
  }

  const sevBadge =
    sev === 'critical' || sev === 'high'
      ? 'bg-rose-500/18 text-rose-400 border-rose-500/40'
      : sev === 'medium'
      ? 'bg-amber-500/18 text-amber-400 border-amber-500/40'
      : 'bg-[#14E6B8]/18 text-[#14E6B8] border-[#14E6B8]/40';

  const firstObserved = formatObservedTime(
    origin?.patientZero?.firstSeenTimestamp ||
      currentIncident.pipelineStartedAt ||
      currentIncident.ingestion?.timestamp,
  );
  const totalSources = origin?.timeline?.length || Math.max(1, satellites.length);

  // Radial SVG coordinates around center (280, 185)
  const cx = 280;
  const cy = 185;
  const rx = 175;
  const ry = 115;

  const positionedNodes = satellites.map((sat, idx) => {
    const angleStart = -Math.PI * 0.72;
    const angleStep =
      satellites.length > 1 ? (Math.PI * 1.44) / (satellites.length - 1) : 0;
    const theta = satellites.length === 1 ? -Math.PI * 0.5 : angleStart + idx * angleStep;
    const x = cx + Math.cos(theta) * rx;
    const y = cy + Math.sin(theta) * ry;
    return { ...sat, x, y };
  });

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            Investigation
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            Trace the origin and evolution of a claim across sources
          </p>
        </div>

        {incidents.length > 1 && setCurrentIncidentId && (
          <div className="relative">
            <select
              value={currentIncident.id}
              onChange={(e) => setCurrentIncidentId(e.target.value)}
              aria-label="Select claim to investigate"
              className="appearance-none max-w-[320px] pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer truncate"
            >
              {incidents.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id}: {c.claimText.slice(0, 52)}...
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        )}
      </div>

      {/* 3-Column Investigation Workspace matching Reference Image 2 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Claim Metadata Card */}
        <div className="xl:col-span-3 premium-card p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">Claim</div>
            <h2 className="text-[17px] font-semibold leading-snug text-[var(--page-fg)]">
              “{currentIncident.claimText}”
            </h2>
            <OriginalPost incident={currentIncident} />

            <div className="pt-2 space-y-3 border-t border-[var(--border-subtle)] text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Severity</span>
                <span
                  className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize ${sevBadge}`}
                >
                  {sev}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Canonical ID</span>
                <span className="font-mono-code text-xs font-medium text-[#14E6B8] truncate">
                  {currentIncident.id}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">First Observed</span>
                <span className="text-xs font-medium text-[var(--page-fg)] text-right">
                  {firstObserved}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Total Sources</span>
                <span className="font-mono-code font-semibold text-[var(--page-fg)]">
                  {totalSources}
                </span>
              </div>
            </div>

            {origin?.summary && (
              <div className="pt-3 border-t border-[var(--border-subtle)]">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  Origin Assessment
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {origin.summary}
                </p>
              </div>
            )}

            {origin?.aliases && origin.aliases.length > 0 && (
              <div className="pt-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                  Merged Phrasings ({origin.aliases.length})
                </div>
                <div className="space-y-1">
                  {origin.aliases.slice(0, 3).map((alias, idx) => (
                    <div
                      key={idx}
                      className="text-[11.5px] text-[var(--text-muted)] bg-[var(--bg-sunken)] px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] line-clamp-2"
                    >
                      “{alias}”
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Center: Radial Origin Propagation Node Graph matching Reference Image 2 */}
        <div className="xl:col-span-6 premium-card p-4 relative overflow-hidden flex flex-col justify-center min-h-[380px]">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, rgba(20, 230, 184, 0.08) 0%, transparent 62%)',
            }}
          />

          <svg viewBox="0 0 560 370" className="w-full h-full max-h-[390px] relative z-10">
            <defs>
              <radialGradient id="invClaimOrb" cx="40%" cy="35%" r="65%">
                <stop offset="0%" stopColor="#FB7185" />
                <stop offset="55%" stopColor="#EF4444" />
                <stop offset="100%" stopColor="#991B1B" />
              </radialGradient>
              <radialGradient id="invClaimGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#EF4444" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#EF4444" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Curved dotted connection arcs from Claim center to Satellite sources */}
            {positionedNodes.map((node) => {
              const mx = (cx + node.x) / 2;
              const my = (cy + node.y) / 2 - 22;
              const isHot = hoveredId === node.id || hoveredId === 'claim';
              return (
                <path
                  key={`link-${node.id}`}
                  d={`M ${node.x} ${node.y} Q ${mx} ${my} ${cx} ${cy}`}
                  fill="none"
                  stroke={node.ring}
                  strokeOpacity={isHot ? 0.9 : 0.45}
                  strokeWidth={isHot ? 2 : 1.3}
                  strokeDasharray="3 4"
                />
              );
            })}

            {/* Satellite Source Nodes */}
            {positionedNodes.map((node) => {
              const labelOnLeft = node.x < cx;
              return (
                <g
                  key={node.id}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r="23"
                    fill="#081620"
                    stroke={node.ring}
                    strokeWidth={hoveredId === node.id ? 2.5 : 1.8}
                  />
                  <circle cx={node.x} cy={node.y} r="17" fill={node.bg} />
                  <text
                    x={node.x}
                    y={node.y + 4}
                    textAnchor="middle"
                    fill={node.ring}
                    fontSize="11"
                    fontWeight="700"
                  >
                    {node.platform.slice(0, 2).toUpperCase()}
                  </text>

                  {/* Node title & sublabel */}
                  <text
                    x={labelOnLeft ? node.x - 32 : node.x + 32}
                    y={node.y - 3}
                    textAnchor={labelOnLeft ? 'end' : 'start'}
                    fill="var(--page-fg)"
                    fontSize="12"
                    fontWeight="600"
                  >
                    {node.label.length > 22 ? `${node.label.slice(0, 20)}...` : node.label}
                  </text>
                  <text
                    x={labelOnLeft ? node.x - 32 : node.x + 32}
                    y={node.y + 12}
                    textAnchor={labelOnLeft ? 'end' : 'start'}
                    fill="#8CA4B5"
                    fontSize="10"
                  >
                    ({node.sublabel})
                  </text>
                </g>
              );
            })}

            {/* Central Claim Node */}
            <g
              onMouseEnter={() => setHoveredId('claim')}
              onMouseLeave={() => setHoveredId(null)}
              className="cursor-pointer"
            >
              <circle cx={cx} cy={cy} r="54" fill="url(#invClaimGlow)" />
              <circle
                cx={cx}
                cy={cy}
                r="29"
                fill="url(#invClaimOrb)"
                stroke="#FCA5A5"
                strokeWidth="2"
              />
              <text
                x={cx}
                y={cy + 4}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="12"
                fontWeight="700"
              >
                Claim
              </text>
            </g>
          </svg>

          {satellites.length <= 1 && (
            <div className="text-center text-[11.5px] text-[var(--text-muted)] pb-1">
              Single-source sighting so far — no additional cross-platform spread hops recorded.
            </div>
          )}
        </div>

        {/* Right: Claim Timeline Card matching Reference Image 2 */}
        <div className="xl:col-span-3 premium-card p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)] mb-5">
              Claim Timeline
            </h2>

            <div className="relative pl-5 space-y-5 before:content-[''] before:absolute before:left-[6px] before:top-2 before:bottom-2 before:w-px before:bg-[var(--border-subtle)]">
              {timelineItems.map((item, idx) => (
                <div key={idx} className="relative">
                  <span
                    className={`w-3 h-3 rounded-full absolute -left-5 top-1 border-2 ${
                      idx === 0
                        ? 'bg-[#14E6B8] border-[#050D12] shadow-[0_0_10px_#14E6B8]'
                        : 'bg-[#091720] border-[#14E6B8]'
                    }`}
                  />
                  <div className="flex items-start justify-between gap-2 text-[12.5px]">
                    <span className="font-mono-code text-[11px] text-[var(--text-muted)] shrink-0">
                      {item.time}
                    </span>
                    <div className="text-right text-[var(--page-fg)] font-medium leading-snug">
                      {item.text}
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 ml-1.5 text-[#14E6B8] hover:underline"
                          title="Open source URL"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {currentIncident.auditTrail && currentIncident.auditTrail.length > 0 && (
            <div className="mt-6 pt-4 border-t border-[var(--border-subtle)] space-y-2">
              <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--text-muted)]">
                Neo4j Provenance Log
              </div>
              {currentIncident.auditTrail.slice(-3).map((evt, idx) => (
                <div
                  key={idx}
                  className="text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-2"
                >
                  <span className="truncate font-mono-code text-[var(--page-fg)]">
                    {evt.action}
                  </span>
                  <span className="shrink-0 opacity-75">{formatObservedTime(evt.timestamp)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
