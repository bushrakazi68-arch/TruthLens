import { ClaimSeverity, IncidentClaim, PipelineStage } from '../types';

export const STAGE_LABEL: Record<PipelineStage, string> = {
  idle: 'Idle',
  ingestion: 'Ingestion',
  detector: 'Claim Detector',
  origin_tracer: 'Origin Tracer',
  spread_predictor: 'Spread Predictor',
  rag_drafter: 'Evidence / RAG',
  hitl_gate: 'Human Review',
  dispatched: 'Dispatched',
};

export function severityOf(incident?: IncidentClaim): ClaimSeverity {
  return incident?.detector?.severity ?? 'medium';
}

export function severityTone(severity: ClaimSeverity) {
  switch (severity) {
    case 'critical':
      return {
        text: 'text-rose-700 dark:text-rose-400',
        bg: 'bg-rose-500/12',
        border: 'border-rose-500/35',
        bar: 'bg-rose-500',
        leftStripe: 'border-l-4 border-l-rose-500',
        pulse: true,
        label: 'Critical Alert',
      };
    case 'high':
      return {
        text: 'text-amber-700 dark:text-amber-400',
        bg: 'bg-amber-500/12',
        border: 'border-amber-500/35',
        bar: 'bg-amber-500',
        leftStripe: 'border-l-4 border-l-amber-500',
        pulse: false,
        label: 'High Alert',
      };
    case 'medium':
      return {
        text: 'text-cyan-700 dark:text-cyan-400',
        bg: 'bg-cyan-500/12',
        border: 'border-cyan-500/35',
        bar: 'bg-cyan-500',
        leftStripe: 'border-l-4 border-l-cyan-500',
        pulse: false,
        label: 'Medium',
      };
    default:
      return {
        text: 'text-emerald-700 dark:text-emerald-400',
        bg: 'bg-emerald-500/12',
        border: 'border-emerald-500/35',
        bar: 'bg-emerald-500',
        leftStripe: 'border-l-4 border-l-emerald-500',
        pulse: false,
        label: 'Low',
      };
  }
}

export function formatReach(n?: number) {
  if (!n) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(n);
}

export function reviewLabel(incident: IncidentClaim) {
  if (incident.currentStage === 'dispatched') return 'Resolved';
  if (incident.humanReview.status === 'rejected') return 'Rejected';
  if (incident.humanReview.status === 'pending') return 'Under Review';
  return 'New';
}

/**
 * Format an incident timestamp as a concise relative age string
 * ("just now", "3m ago", "1h ago", "8d ago", "68d ago").
 */
export function claimRelativeAge(incident: IncidentClaim): string {
  const raw =
    incident.pipelineStartedAt ||
    incident.ingestion?.timestamp ||
    incident.origin?.patientZero?.firstSeenTimestamp;
  if (!raw) return 'recent';
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return 'recent';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}
