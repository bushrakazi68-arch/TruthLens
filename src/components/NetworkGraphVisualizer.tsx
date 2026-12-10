import React, { useEffect, useMemo, useState } from 'react';
import { GitBranch, ShieldCheck, AlertOctagon, Info, Activity } from 'lucide-react';
import { IncidentClaim, NetworkNode } from '../types';
import { formatReach } from '../lib/ui';
import { useTheme } from '../context/ThemeContext';

interface NetworkGraphVisualizerProps {
  incident: IncidentClaim;
  onNavigateBackToPipeline?: () => void;
  /** Compact mode fits smoothly inside the Spread Intelligence dashboard card. */
  compact?: boolean;
}

export const NetworkGraphVisualizer: React.FC<NetworkGraphVisualizerProps> = ({
  incident,
  compact = false,
}) => {
  const { theme } = useTheme();
  const isLight = theme === 'light';
  const gridStroke = isLight ? '#CBD5E1' : '#1E3342';
  const gridOpacity = isLight ? 0.55 : 0.65;
  const labelFill = isLight ? '#0B1924' : '#E4EEF5';
  const ringStroke = isLight ? '#059669' : '#14E6B8';

  const [simulationMode, setSimulationMode] = useState<'uncontained' | 'contained'>('contained');
  const [selectedNode, setSelectedNode] = useState<NetworkNode | null>(
    incident.spread?.networkNodes[0] || null,
  );

  // Sync selected node whenever the user picks a different claim
  useEffect(() => {
    setSelectedNode(incident.spread?.networkNodes[0] || null);
  }, [incident.id, incident.spread]);

  const spread = incident.spread;
  const nodes = spread?.networkNodes || [];
  const edges = spread?.networkEdges || [];
  const r0 = spread?.r0ViralFactor;

  const uncontained = spread?.projected6hReachUncontained ?? 0;
  const contained = spread?.projected6hReachContained ?? 0;
  const reduction = spread?.reductionPercentage ?? 0;
  const containedPct = uncontained > 0 ? Math.max(3, Math.round((contained / uncontained) * 100)) : 0;

  const realOutlets = incident.origin?.timeline?.length ?? 0;
  const projectedCount = nodes.filter(
    (n) => n.type === 'community' || n.type === 'susceptible_hub',
  ).length;

  // Dynamically frame viewBox tightly around actual node positions so clusters fill the canvas cleanly
  const viewBox = useMemo(() => {
    if (nodes.length === 0) {
      return { x: 0, y: 0, w: 720, h: 260 };
    }
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const padX = 110;
    const padTop = 44;
    const padBottom = 64;
    const rawW = Math.max(460, maxX - minX + padX * 2);
    const rawH = Math.max(210, maxY - minY + padTop + padBottom);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2 + (padBottom - padTop) / 4;

    return {
      x: Math.round(cx - rawW / 2),
      y: Math.round(cy - rawH / 2),
      w: Math.round(rawW),
      h: Math.round(rawH),
    };
  }, [nodes]);

  const gridLines = useMemo(() => {
    const hLines: number[] = [];
    const vLines: number[] = [];
    const startY = Math.ceil(viewBox.y / 50) * 50;
    for (let y = startY; y < viewBox.y + viewBox.h; y += 50) hLines.push(y);
    const startX = Math.ceil(viewBox.x / 100) * 100;
    for (let x = startX; x < viewBox.x + viewBox.w; x += 100) vLines.push(x);
    return { hLines, vLines };
  }, [viewBox]);

  const getNodeColor = (node: NetworkNode) => {
    if (node.type === 'seed') return { fill: '#EF4444', stroke: '#FCA5A5' };
    if (node.type === 'bridge') return { fill: '#F59E0B', stroke: '#FCD34D' };
    return simulationMode === 'contained'
      ? { fill: '#10B981', stroke: '#34D399' }
      : { fill: '#E11D48', stroke: '#FB7185' };
  };

  const isPlaceholder = (n: NetworkNode) => n.id === 'no-outlet';

  const roleText = (node: NetworkNode) => {
    if (isPlaceholder(node)) {
      return 'Placeholder anchor only (no origin URL recorded); used to ground projected clusters.';
    }
    switch (node.type) {
      case 'seed':
        return 'First outlet on record carrying this claim — treated as the origin.';
      case 'bridge':
        return 'Secondary outlet that amplified and extended the claim reach.';
      case 'susceptible_hub':
        return 'Projected mainstream / aggregator cluster before wide exposure (model estimate).';
      default:
        return 'Projected audience cluster at risk if spread continues (model estimate).';
    }
  };

  const modeToggle = (
    <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg p-0.5 inline-flex items-center gap-0.5 shrink-0">
      <button
        type="button"
        onClick={() => setSimulationMode('contained')}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
          simulationMode === 'contained'
            ? 'bg-[#14E6B8] text-[#04211A] shadow-sm'
            : 'text-[var(--text-muted)] hover:text-[var(--page-fg)]'
        }`}
      >
        <ShieldCheck className="w-3 h-3" />
        <span>Contained</span>
      </button>
      <button
        type="button"
        onClick={() => setSimulationMode('uncontained')}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
          simulationMode === 'uncontained'
            ? 'bg-rose-500 text-white shadow-sm'
            : 'text-[var(--text-muted)] hover:text-[var(--page-fg)]'
        }`}
      >
        <AlertOctagon className="w-3 h-3" />
        <span>Uncontained</span>
      </button>
    </div>
  );

  return (
    <div className={compact ? 'space-y-3' : 'space-y-5'}>
      {!compact && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-[#14E6B8]/12 border border-[#14E6B8]/35 flex items-center justify-center shrink-0">
                <GitBranch className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              </span>
              <h2 className="text-sm font-semibold text-[var(--page-fg)]">Spread Topology</h2>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              {realOutlets === 0
                ? 'No outlet provenance recorded (placeholder anchor). '
                : `${realOutlets} observed outlet${realOutlets === 1 ? '' : 's'} (solid) · `}
              {projectedCount} projected cluster{projectedCount === 1 ? '' : 's'} (dashed).
            </p>
          </div>
          {modeToggle}
        </div>
      )}

      {/* Main Responsive Layout: Topology Canvas + Node Inspector */}
      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-12 gap-3 items-stretch' : 'lg:grid-cols-3 gap-5'}`}>
        {/* Left/Center Canvas */}
        <div
          className={`${
            compact ? 'md:col-span-8 min-h-[250px]' : 'lg:col-span-2 min-h-[380px]'
          } bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-xl p-3.5 relative overflow-hidden flex flex-col justify-between`}
        >
          {/* Top Metrics & Toggle Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 z-10 text-[11px] font-mono-code">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[var(--page-fg)] font-semibold">{nodes.length} nodes</span>
              <span className="text-[var(--border-strong)]">·</span>
              <span className="text-[var(--accent-primary)] font-semibold">{edges.length} edges</span>
              <span className="text-[var(--border-strong)]">·</span>
              <span className="text-[var(--text-muted)]">
                R0: <strong className="text-amber-400">{r0 ?? '—'}</strong>
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase border ${
                  simulationMode === 'contained'
                    ? 'bg-[#14E6B8]/12 text-[#14E6B8] border-[#14E6B8]/35'
                    : 'bg-rose-500/12 text-rose-400 border-rose-500/35'
                }`}
              >
                {simulationMode === 'contained'
                  ? reduction
                    ? `-${reduction}% reach`
                    : 'contained'
                  : 'unmitigated'}
              </span>
            </div>

            {compact && modeToggle}
          </div>

          {/* Vector Cascade Topology Canvas */}
          <div className={`w-full relative my-1 ${compact ? 'h-[178px]' : 'flex-1 min-h-[260px]'}`}>
            <svg
              viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
              preserveAspectRatio="xMidYMid meet"
              className="w-full h-full select-none"
            >
              <defs>
                <filter id="tlCascadeGlow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="3.2" result="blur" />
                  <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
              </defs>

              <g opacity={gridOpacity} stroke={gridStroke} strokeWidth="0.6">
                {gridLines.hLines.map((y) => (
                  <line
                    key={`gy-${y}`}
                    x1={viewBox.x}
                    y1={y}
                    x2={viewBox.x + viewBox.w}
                    y2={y}
                    strokeDasharray="4 4"
                  />
                ))}
                {gridLines.vLines.map((x) => (
                  <line
                    key={`gx-${x}`}
                    x1={x}
                    y1={viewBox.y}
                    x2={x}
                    y2={viewBox.y + viewBox.h}
                    strokeDasharray="4 4"
                  />
                ))}
              </g>

              {/* Edges */}
              {edges.map((edge, idx) => {
                const s = nodes.find((n) => n.id === edge.source);
                const t = nodes.find((n) => n.id === edge.target);
                if (!s || !t) return null;
                const projectedTarget = t.type === 'community' || t.type === 'susceptible_hub';
                const blocked = simulationMode === 'contained' && projectedTarget;
                return (
                  <line
                    key={`edge-${idx}`}
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    stroke={blocked ? '#14E6B8' : projectedTarget ? '#F43F5E' : '#FB7185'}
                    strokeWidth={Math.max(1.6, edge.intensity * 3)}
                    strokeDasharray={projectedTarget ? '5 4' : 'none'}
                    opacity={blocked ? 0.58 : 0.9}
                  />
                );
              })}

              {/* Nodes */}
              {nodes.map((node) => {
                const color = getNodeColor(node);
                const isSelected = selectedNode?.id === node.id;
                return (
                  <g
                    key={node.id}
                    onClick={() => setSelectedNode(node)}
                    className="cursor-pointer transition-transform duration-150 hover:scale-110"
                    style={{ transformOrigin: `${node.x}px ${node.y}px` }}
                  >
                    {isSelected && (
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={node.size + 6}
                        fill="none"
                        stroke={ringStroke}
                        strokeWidth="2"
                        strokeDasharray="3 3"
                      />
                    )}
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={node.size}
                      fill={color.fill}
                      stroke={color.stroke}
                      strokeWidth="2.4"
                      strokeDasharray={
                        node.type === 'community' || node.type === 'susceptible_hub' ? '4 3' : 'none'
                      }
                      filter={node.type === 'seed' || isSelected ? 'url(#tlCascadeGlow)' : undefined}
                    />
                    <text
                      x={node.x}
                      y={node.y + node.size + 15}
                      fill={labelFill}
                      fontSize="11"
                      fontFamily="monospace"
                      textAnchor="middle"
                      fontWeight="600"
                    >
                      {node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Bottom Legend Bar */}
          <div className="border-t border-[var(--border-subtle)] pt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)] font-mono-code">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-red-500 inline-block" />
                <span>Origin</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                <span>Amplifier</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full border border-dashed border-[var(--accent-primary)] inline-block" />
                <span>Projected</span>
              </span>
            </div>
            <span className="opacity-75">Click node</span>
          </div>
        </div>

        {/* Right Node Inspector */}
        <div className={`${compact ? 'md:col-span-4 flex flex-col gap-3' : 'space-y-4'}`}>
          <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-xl p-3.5 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-subtle)] text-[11px] font-mono-code">
                <span className="text-[var(--text-muted)] inline-flex items-center gap-1.5 font-semibold">
                  <Info className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  NODE DETAILS
                </span>
                <span className="px-2 py-0.5 rounded bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--accent-primary)] text-[10px] font-semibold uppercase">
                  {selectedNode ? selectedNode.type.replace('_', ' ') : 'none'}
                </span>
              </div>

              {selectedNode ? (
                <div className="mt-2.5 space-y-2.5 text-xs">
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] uppercase font-mono-code">Label</div>
                    <div className="text-[13.5px] font-bold text-[var(--page-fg)] mt-0.5 truncate" title={selectedNode.label}>
                      {selectedNode.label}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-[var(--bg-surface)] px-2.5 py-2 rounded-lg border border-[var(--border-subtle)]">
                      <span className="text-[10px] text-[var(--text-muted)] block font-mono-code">Links</span>
                      <strong className="text-sm text-[var(--accent-primary)] tabular-nums">{selectedNode.degree}</strong>
                    </div>
                    <div className="bg-[var(--bg-surface)] px-2.5 py-2 rounded-lg border border-[var(--border-subtle)]">
                      <span className="text-[10px] text-[var(--text-muted)] block font-mono-code">Kind</span>
                      <strong className="text-[11px] uppercase text-[var(--page-fg)]">
                        {isPlaceholder(selectedNode)
                          ? 'placeholder'
                          : selectedNode.type === 'seed' || selectedNode.type === 'bridge'
                          ? 'observed'
                          : 'projected'}
                      </strong>
                    </div>
                  </div>

                  <div className="bg-[var(--bg-surface)] p-2.5 rounded-lg border border-[var(--border-subtle)] text-[11px] leading-relaxed text-[var(--text-muted)]">
                    <strong className="text-[var(--page-fg)] block mb-0.5 font-mono-code text-[10px] uppercase">
                      Role
                    </strong>
                    {roleText(selectedNode)}
                  </div>
                </div>
              ) : (
                <div className="text-center py-6 text-[var(--text-muted)] text-xs">
                  Select a node to inspect it
                </div>
              )}
            </div>
          </div>

          {!compact && (
            <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-xl p-4">
              <h3 className="text-xs font-mono-code uppercase text-[var(--page-fg)] font-bold mb-3 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>6-hour reach projection</span>
              </h3>
              {spread ? (
                <div className="space-y-3 text-xs">
                  <div>
                    <div className="flex justify-between text-[11px] font-mono-code mb-1">
                      <span className="text-rose-400">Uncontained</span>
                      <span className="text-[var(--page-fg)] font-bold">~{formatReach(uncontained)}</span>
                    </div>
                    <div className="w-full bg-[var(--bg-surface)] rounded-full h-2 overflow-hidden border border-[var(--border-subtle)]">
                      <div className="bg-rose-500 h-full rounded-full" style={{ width: '100%' }} />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] font-mono-code mb-1">
                      <span className="text-[var(--accent-primary)]">With counter-narrative</span>
                      <span className="text-[var(--accent-primary)] font-bold">~{formatReach(contained)}</span>
                    </div>
                    <div className="w-full bg-[var(--bg-surface)] rounded-full h-2 overflow-hidden border border-[var(--border-subtle)]">
                      <div className="bg-[#14E6B8] h-full rounded-full" style={{ width: `${containedPct}%` }} />
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">Spread not yet modelled for this claim.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
