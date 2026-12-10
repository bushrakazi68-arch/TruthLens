import React from 'react';
import { BarChart3, ChevronDown, ChevronUp, Clock, MapPin } from 'lucide-react';
import type { VoiceAnalyticsEvidence } from '../../services/voice/VoiceSessionManager';

interface VoiceConclusionCardProps {
  evidence: VoiceAnalyticsEvidence;
  expanded: boolean;
  onToggleExpand: () => void;
  onRequestSpokenDetails: () => void;
  connected: boolean;
}

function pickSummaryMetrics(ev: VoiceAnalyticsEvidence): {
  scope: string;
  period: string;
  freshness: string;
  headlineStats: Array<{ label: string; value: string }>;
} {
  const r = ev.result || {};
  const primary = r.primary || r;
  const metrics = primary.metrics || r.summary || {};
  const scope =
    primary.region ||
    r.geographic_scope ||
    (ev.arguments?.region as string) ||
    (ev.arguments?.scope as string) ||
    'TruthLens Dataset';
  const period =
    r.time_window?.time_period ||
    r.time_period ||
    (ev.arguments?.time_period as string) ||
    'all';
  const newest =
    r.data_freshness?.newest_record_at ||
    r.data_freshness?.queried_at ||
    ev.receivedAt;
  const freshness = newest
    ? new Date(newest).toString() !== 'Invalid Date'
      ? new Date(newest).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : String(newest)
    : ev.receivedAt;

  const stats: Array<{ label: string; value: string }> = [];

  if (r.dropped === true) {
    stats.push({ label: 'Verdict', value: r.is_misinformation ? 'Misinformation' : 'Not Misinfo' });
    if (typeof r.severity === 'number') {
      stats.push({ label: 'Severity', value: `${r.severity} / 10` });
    }
    if (typeof r.confidence === 'number') {
      stats.push({ label: 'Confidence', value: `${Math.round(r.confidence * 100)}%` });
    }
    stats.push({ label: 'Pipeline Stage', value: 'Dropped (Stage 1)' });
  } else if (typeof metrics.total_claims === 'number') {
    stats.push({ label: 'Matched Claims', value: String(metrics.total_claims) });
  } else if (typeof r.total_in_window === 'number') {
    stats.push({ label: 'Window Claims', value: String(r.total_in_window) });
  } else if (typeof r.matching_count === 'number') {
    stats.push({ label: 'Matching Claims', value: String(r.matching_count) });
  } else if (r.detector && typeof r.detector.severity === 'number') {
    stats.push({ label: 'Severity', value: `${r.detector.severity}/10` });
  }

  if (r.dropped !== true) {
    if (typeof metrics.flagged_high_critical === 'number') {
      stats.push({ label: 'High / Critical', value: String(metrics.flagged_high_critical) });
    } else if (r.trend_direction) {
      stats.push({ label: 'Trend', value: String(r.trend_direction) });
    } else if (typeof r.risk_score === 'number') {
      stats.push({ label: 'Risk Score', value: r.risk_score.toFixed(2) });
    } else if (r.spread && typeof r.spread.risk_score === 'number') {
      stats.push({ label: 'Risk Score', value: Number(r.spread.risk_score).toFixed(2) });
    }

    if (typeof metrics.under_review === 'number') {
      stats.push({ label: 'Under Review', value: String(metrics.under_review) });
    } else if (typeof r.outlet_count === 'number') {
      stats.push({ label: 'Outlets', value: String(r.outlet_count) });
    } else if (r.origin && typeof r.origin.outlet_count === 'number') {
      stats.push({ label: 'Outlets', value: String(r.origin.outlet_count) });
    }

    if (typeof metrics.indexed_fact_check_count === 'number') {
      stats.push({ label: 'Evidence Docs', value: String(metrics.indexed_fact_check_count) });
    } else if (r.evidence_store && typeof r.evidence_store.total_documents === 'number') {
      stats.push({ label: 'Evidence Docs', value: String(r.evidence_store.total_documents) });
    }
  }

  return { scope, period, freshness, headlineStats: stats.slice(0, 4) };
}

export const VoiceConclusionCard: React.FC<VoiceConclusionCardProps> = ({
  evidence,
  expanded,
  onToggleExpand,
  onRequestSpokenDetails,
  connected,
}) => {
  const { scope, period, freshness, headlineStats } = pickSummaryMetrics(evidence);
  const noData = evidence.result?.data_available === false || evidence.result?.primary?.data_available === false;

  return (
    <div className="premium-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--page-fg)]">
            <BarChart3 className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Grounded Backend Snapshot</span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
            <MapPin className="w-3 h-3 text-[var(--accent-primary)]" />
            {scope}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11px] font-mono-code text-[var(--text-muted)]">
            {period}
          </span>
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
          <Clock className="w-3 h-3" />
          <span>Data: {freshness}</span>
        </span>
      </div>

      {noData ? (
        <div className="rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] px-3 py-2 text-xs text-amber-400">
          No matching records found in the current TruthLens dataset for this scope/filter.
        </div>
      ) : (
        headlineStats.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {headlineStats.map((st) => (
              <div
                key={st.label}
                className="rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] px-3 py-2"
              >
                <div className="text-base font-bold text-[var(--page-fg)] tabular-nums">
                  {st.value}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">{st.label}</div>
              </div>
            ))}
          </div>
        )
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={onToggleExpand}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
        >
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{expanded ? 'Hide detailed analytics & methodology' : 'Show detailed analytics & methodology'}</span>
        </button>

        {connected && !expanded && (
          <button
            type="button"
            onClick={onRequestSpokenDetails}
            className="px-2.5 py-1 rounded-lg bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[11px] font-medium text-[var(--accent-primary)] hover:opacity-90 cursor-pointer"
          >
            Ask assistant to explain methodology
          </button>
        )}
      </div>
    </div>
  );
};
