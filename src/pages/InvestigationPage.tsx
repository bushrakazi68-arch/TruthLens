import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Radio,
  Play,
  Share2,
  Newspaper,
  MessageSquare,
  Globe,
  ExternalLink,
} from 'lucide-react';
import { IncidentClaim, MainAppPage } from '../types';
import { severityOf } from '../lib/ui';
import { OriginalPost } from '../components/LanguageBadge';
import { useLanguage } from '../context/LanguageContext';
import { markLiveClaimsScrollRestore } from './LiveClaimsPage';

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

const OUTLET_OFFICIAL_URLS: Array<[RegExp, string]> = [
  [/vishvas.*marathi/i, 'https://www.vishvasnews.com/marathi/'],
  [/vishvas/i, 'https://www.vishvasnews.com/'],
  [/factly.*telugu/i, 'https://telugu.factly.in/'],
  [/factly/i, 'https://factly.in/'],
  [/boom.*hindi/i, 'https://hindi.boomlive.in/'],
  [/boom/i, 'https://www.boomlive.in/'],
  [/alt\s*news/i, 'https://www.altnews.in/'],
  [/pib/i, 'https://pib.gov.in/'],
  [/snopes/i, 'https://www.snopes.com/'],
  [/afp/i, 'https://factcheck.afp.com/'],
  [/politifact/i, 'https://www.politifact.com/'],
  [/reuters/i, 'https://www.reuters.com/'],
  [/bbc/i, 'https://www.bbc.com/news'],
  [/associated\s*press|\bap\s*news\b/i, 'https://apnews.com/'],
  [/the\s*quint|webqoof/i, 'https://www.thequint.com/news/webqoof'],
  [/india\s*today/i, 'https://www.indiatoday.in/fact-check'],
  [/youtube/i, 'https://www.youtube.com/'],
  [/reddit/i, 'https://www.reddit.com/'],
  [/telegram/i, 'https://t.me/'],
  [/whatsapp/i, 'https://www.whatsapp.com/'],
  [/tiktok/i, 'https://www.tiktok.com/'],
  [/twitter|\bx\b/i, 'https://x.com/'],
];

function safeHttpUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = String(raw).trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function resolveOfficialSourceUrl(
  rawUrl: string | undefined,
  label: string,
  platform: string,
  incident?: IncidentClaim,
): string {
  const direct = safeHttpUrl(rawUrl);
  if (direct) return direct;

  const matchedRag = incident?.ragDrafter?.sources?.find((s) => {
    const u = safeHttpUrl(s.url);
    return u && (label.toLowerCase().includes(s.organization.toLowerCase()) || s.organization.toLowerCase().includes(label.toLowerCase()));
  });
  if (matchedRag?.url) return matchedRag.url;

  const mediaUrl = safeHttpUrl(incident?.ingestion?.mediaUrl);
  if (mediaUrl) return mediaUrl;

  const combined = `${label} ${platform}`;
  for (const [pattern, officialHome] of OUTLET_OFFICIAL_URLS) {
    if (pattern.test(combined)) return officialHome;
  }

  const query = [label, incident?.claimText?.slice(0, 70)].filter(Boolean).join(' ');
  return `https://www.google.com/search?q=${encodeURIComponent(query || 'news source')}`;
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
  setPage,
}) => {
  const { tr } = useLanguage();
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
        const label = item.outlet || item.platform;
        seen.set(key, {
          id: `tl-${idx}`,
          label,
          sublabel: idx === 0 ? 'Original Post' : item.platform,
          platform: item.platform,
          ring: vis.ring,
          bg: vis.bg,
          url: resolveOfficialSourceUrl(item.url, label, item.platform, currentIncident),
        });
      }
    });

    if (seen.size === 0 && origin) {
      const pz = origin.patientZero;
      const pzVis = platformVisual(pz.platform, true);
      const pzLabel = pz.username ? `@${pz.username.replace(/^@/, '')}` : pz.platform;
      seen.set('pz', {
        id: 'pz',
        label: pzLabel,
        sublabel: 'Original Post',
        platform: pz.platform,
        ring: pzVis.ring,
        bg: pzVis.bg,
        url: resolveOfficialSourceUrl(undefined, pzLabel, pz.platform, currentIncident),
      });

      (origin.hops ?? []).forEach((hop, idx) => {
        const key = `${hop.platform}-${hop.targetNode}`;
        if (!seen.has(key) && seen.size < 6) {
          const vis = platformVisual(hop.platform, false);
          const hopLabel = hop.targetNode || hop.platform;
          seen.set(key, {
            id: hop.id || `hop-${idx}`,
            label: hopLabel,
            sublabel: `${hop.platform} · +${Math.round(hop.delaySeconds / 60)}m`,
            platform: hop.platform,
            ring: vis.ring,
            bg: vis.bg,
            url: resolveOfficialSourceUrl(undefined, hopLabel, hop.platform, currentIncident),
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

  const pageHeader = (
    <div className="flex items-start gap-3.5">
      {setPage && (
        <button
          type="button"
          onClick={() => {
            markLiveClaimsScrollRestore(currentIncident?.id);
            setPage('live_claims');
          }}
          aria-label="Back to Live Claims"
          title={tr('Back to Live Claims (resume scroll position)')}
          className="mt-0.5 p-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/55 text-[var(--page-fg)] hover:text-[#14E6B8] cursor-pointer transition-colors shrink-0"
        >
          <ArrowLeft className="w-4.5 h-4.5" />
        </button>
      )}
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
          {tr('Investigation')}
        </h1>
        <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
          {tr('Trace the origin and evolution of a claim across sources')}
        </p>
      </div>
    </div>
  );

  if (!currentIncident) {
    return (
      <div className="space-y-4">
        {pageHeader}
        <div className="premium-card p-10 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            {tr('No claim selected yet. Pick one from Live Claims or ingest a signal to inspect its provenance graph.')}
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
      {pageHeader}

      {/* 3-Column Investigation Workspace matching Reference Image 2 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Claim Metadata Card */}
        <div className="xl:col-span-3 premium-card p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">{tr('Claim')}</div>
            <h2 className="text-[17px] font-semibold leading-snug text-[var(--page-fg)]">
              “{tr(currentIncident.claimText)}”
            </h2>
            <OriginalPost incident={currentIncident} />

            <div className="pt-2 space-y-3 border-t border-[var(--border-subtle)] text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{tr('Severity')}</span>
                <span
                  className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize ${sevBadge}`}
                >
                  {tr(sev)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{tr('Canonical ID')}</span>
                <span className="font-mono-code text-xs font-medium text-[#14E6B8] truncate">
                  {currentIncident.id}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{tr('First Observed')}</span>
                <span className="text-xs font-medium text-[var(--page-fg)] text-right">
                  {firstObserved}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">{tr('Total Sources')}</span>
                <span className="font-mono-code font-semibold text-[var(--page-fg)]">
                  {totalSources}
                </span>
              </div>
            </div>

            {origin?.summary && (
              <div className="pt-3 border-t border-[var(--border-subtle)]">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  {tr('Origin Assessment')}
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {tr(origin.summary)}
                </p>
              </div>
            )}

            {origin?.aliases && origin.aliases.length > 0 && (
              <div className="pt-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                  {tr('Merged Phrasings')} ({origin.aliases.length})
                </div>
                <div className="space-y-1">
                  {origin.aliases.slice(0, 3).map((alias, idx) => (
                    <div
                      key={idx}
                      className="text-[11.5px] text-[var(--text-muted)] bg-[var(--bg-sunken)] px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] line-clamp-2"
                    >
                      “{tr(alias)}”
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

            {/* Satellite Source Nodes — click redirects to official source; fast zoom on hover */}
            {positionedNodes.map((node) => {
              const labelOnLeft = node.x < cx;
              const isHovered = hoveredId === node.id;
              const sourceHref =
                node.url ||
                resolveOfficialSourceUrl(undefined, node.label, node.platform, currentIncident);
              return (
                <a
                  key={node.id}
                  href={sourceHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open official source: ${node.label}`}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className="cursor-pointer focus:outline-none"
                >
                  <title>{`Open official source: ${node.label} (${sourceHref})`}</title>
                  <g>
                    {/* Animated symbol ring & badge around exact node center */}
                    <g
                      style={{
                        transform: isHovered ? 'scale(1.16)' : 'scale(1)',
                        transformOrigin: `${node.x}px ${node.y}px`,
                        transition: 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                    >
                      {isHovered && (
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r="29"
                          fill="none"
                          stroke={node.ring}
                          strokeOpacity={0.35}
                          strokeWidth="2"
                        />
                      )}
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r="23"
                        fill="#081620"
                        stroke={node.ring}
                        strokeWidth={isHovered ? 2.6 : 1.8}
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
                    </g>

                    {/* Node title & sublabel */}
                    <text
                      x={labelOnLeft ? node.x - 32 : node.x + 32}
                      y={node.y - 3}
                      textAnchor={labelOnLeft ? 'end' : 'start'}
                      fill={isHovered ? '#14E6B8' : 'var(--page-fg)'}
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
                      ({node.sublabel}){isHovered ? ' ↗' : ''}
                    </text>
                  </g>
                </a>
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
              {tr('Single-source sighting so far — no additional cross-platform spread hops recorded.')}
            </div>
          )}
        </div>

        {/* Right: Claim Timeline Card matching Reference Image 2 */}
        <div className="xl:col-span-3 premium-card p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)] mb-5">
              {tr('Claim Timeline')}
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
                      {tr(item.text)}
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
                {tr('Neo4j Provenance Log')}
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
