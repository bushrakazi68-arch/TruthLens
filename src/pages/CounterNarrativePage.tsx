import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Download,
  Share2,
  Copy,
  Check,
  X,
  Loader2,
} from 'lucide-react';
import { IncidentClaim, MainAppPage } from '../types';
import { claimRelativeAge, severityOf } from '../lib/ui';
import { ShieldAlert } from 'lucide-react';
import { AuditChainBadge } from '../components/AuditChainBadge';
import { TranslatePanel } from '../components/TranslatePanel';
import { useLanguage } from '../context/LanguageContext';
import {
  canvasToBlob,
  cardFileName,
  counterNarrativeId,
  downloadReportPdf,
  rebuttalOf,
  renderShareCard,
} from '../lib/counterNarrativeShare';
import { EvidenceRefreshResult, SOURCE_TYPE_LABEL, describeRefresh, formatWhen, sourceTypeOf } from '../lib/evidence';
import { AgentTime } from '../components/AgentTime';
import { VerdictBadge } from '../components/VerdictBadge';

const ACTION_LABEL: Record<string, string> = {
  claim_detected: 'Claim detected',
  claim_merged: 'Duplicate wording merged',
  claim_dropped: 'Claim dropped',
  sightings_searched: 'Searched for other posts of this claim',
  origin_traced: 'Origin traced',
  spread_predicted: 'Spread predicted',
  narrative_drafted: 'Counter-narrative drafted',
  narrative_no_evidence: 'No evidence found',
  evidence_fetched: 'Live evidence fetched',
  evidence_refreshed: 'Evidence refreshed on request',
  review_required: 'Flagged for human review',
  review_approved: 'Approved by reviewer',
  review_rejected: 'Rejected by reviewer',
  narrative_published: 'Counter-narrative released',
};

const AGENT_FOR: Record<string, string> = {
  claim_detected: 'Claim Detector',
  claim_merged: 'Claim Detector',
  claim_dropped: 'Claim Detector',
  sightings_searched: 'Origin Tracer',
  origin_traced: 'Origin Tracer',
  spread_predicted: 'Spread Predictor',
  narrative_drafted: 'Narrative Drafter',
  narrative_no_evidence: 'Narrative Drafter',
  evidence_fetched: 'Evidence Fetcher',
  evidence_refreshed: 'Evidence Fetcher',
  review_required: 'Human review gate',
  review_approved: 'Human reviewer',
  review_rejected: 'Human reviewer',
  narrative_published: 'Human reviewer',
};

interface CounterNarrativePageProps {
  currentIncident?: IncidentClaim;
  incidents?: IncidentClaim[];
  setCurrentIncidentId?: (id: string) => void;
  handleReviewDecision: (id: string, approved: boolean) => void;
  onRefreshClaimEvidence?: (id: string) => Promise<EvidenceRefreshResult | null>;
  canEdit?: boolean;
  setPage?: (p: MainAppPage) => void;
}

export const CounterNarrativePage: React.FC<CounterNarrativePageProps> = ({
  currentIncident,
  incidents = [],
  setCurrentIncidentId,
  handleReviewDecision,
  onRefreshClaimEvidence,
  canEdit = true,
  setPage,
}) => {
  const { tr } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [publishState, setPublishState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [publishedAt, setPublishedAt] = useState('');
  const [findState, setFindState] = useState<{ busy: boolean; message: string }>({ busy: false, message: '' });
  const [shareOpen, setShareOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');

  const counter = currentIncident?.ragDrafter?.counterNarrative;
  const sources = currentIncident?.ragDrafter?.sources ?? [];
  const grounded = Boolean(counter?.ragConstraintPassed && sources.length > 0);

  useEffect(() => {
    setPublishState('idle');
    setFindState({ busy: false, message: '' });
    setShareOpen(false);
  }, [currentIncident?.id]);

  if (!currentIncident) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            {tr('Counter Narrative')}
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            {tr('Generate and review evidence-based corrections')}
          </p>
        </div>
        <div className="premium-card p-10 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            {tr('Select a claim from Live Claims to inspect or publish its evidence-grounded counter narrative.')}
          </p>
          {setPage && (
            <button
              type="button"
              onClick={() => setPage('live_claims')}
              className="px-4 py-2 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer"
            >
              {tr('Browse Live Claims')}
            </button>
          )}
        </div>
      </div>
    );
  }

  const sev = severityOf(currentIncident);
  const sevBadge =
    sev === 'critical' || sev === 'high'
      ? 'bg-rose-500/18 text-rose-600 dark:text-rose-400 border-rose-500/40'
      : sev === 'medium'
      ? 'bg-amber-500/18 text-amber-700 dark:text-amber-400 border-amber-500/40'
      : 'bg-[var(--accent-primary)]/18 text-[var(--accent-primary)] border-[var(--accent-primary)]/40';

  const activeText = rebuttalOf(currentIncident);

  const handleCopy = async () => {
    if (!activeText) return;
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const review = currentIncident.humanReview?.status;
  const decided = review === 'approved' || review === 'rejected';
  const trail = currentIncident.auditTrail || [];

  const downloadReport = async () => {
    if (pdfBusy) return;
    setPdfBusy(true);
    setPdfError('');
    try {
      await downloadReportPdf(currentIncident);
    } catch (e) {
      console.error('PDF report failed', e);
      setPdfError('The PDF could not be created. Please try again.');
    } finally {
      setPdfBusy(false);
    }
  };

  /** Records the release decision. Only reachable after a reviewer has approved. */
  const publish = async () => {
    setPublishState('sending');
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(currentIncident.id)}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'internal_register' }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setPublishedAt(data.published_at || new Date().toISOString());
      setPublishState('done');
    } catch {
      setPublishState('error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
              {tr('Counter Narrative')}
            </h1>
            <AgentTime
              incident={currentIncident}
              agents={[
                { key: 'evidence', label: 'Evidence Fetcher' },
                { key: 'narrative', label: 'Narrative Drafter' },
              ]}
            />
          </div>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            {tr('Generate and review evidence-based corrections')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <AuditChainBadge claimId={currentIncident.id} />

          {incidents.length > 1 && setCurrentIncidentId && (
            <div className="relative">
              <select
                value={currentIncident.id}
                onChange={(e) => setCurrentIncidentId(e.target.value)}
                aria-label="Select claim for counter narrative"
                className="appearance-none max-w-[300px] pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]/50 cursor-pointer truncate"
              >
                {incidents.map((c) => (
                  <option key={c.id} value={c.id}>
                    {claimRelativeAge(c)} · {tr(c.claimText).slice(0, 48)}...
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          )}
        </div>
      </div>

      {/* Top Two Cards: Original Claim + Generated Counter Narrative */}
      <TranslatePanel
        fields={{
          claim: currentIncident.claimText,
          rebuttal: activeText || 'Insufficient evidence indexed to draft a correction.',
        }}
      >
        {(translated) => (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Top-Left: Original Claim */}
            <div className="lg:col-span-5 premium-card p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
                  {tr('Original Claim')}
                </div>
                <h2 className="text-[17px] font-semibold leading-snug text-[var(--page-fg)]">
                  “{translated.claim}”
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[var(--border-subtle)]">
                <VerdictBadge incident={currentIncident} />
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize ${sevBadge}`}
                >
                  {sev === 'critical' ? (
                    <ShieldAlert className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
                  ) : sev === 'high' ? (
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : null}
                  {tr(sev)}
                </span>
                <span className="text-[12.5px] text-[var(--text-muted)]">
                  {tr('Confidence')}:{' '}
                  <strong className="font-mono-code text-[var(--page-fg)]">
                    {((currentIncident.detector?.confidence ?? 0) / 100).toFixed(2)}
                  </strong>
                </span>
              </div>
            </div>

            {/* Top-Right: Generated Counter Narrative */}
            <div
              className={`lg:col-span-7 premium-card p-5 space-y-3 border ${
                grounded
                  ? 'border-[var(--accent-primary)]/45 border-l-4 border-l-emerald-500 bg-[var(--accent-primary)]/[0.03]'
                  : 'border-amber-500/45 border-l-4 border-l-amber-500 bg-amber-500/[0.04]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[var(--accent-primary)]">
                  {grounded ? (
                    <CheckCircle2 className="w-4 h-4 text-[var(--accent-primary)]" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  )}
                  <span className={grounded ? 'text-[var(--accent-primary)]' : 'text-amber-700 dark:text-amber-400'}>
                    {grounded
                      ? tr('Generated Counter Narrative')
                      : tr('Insufficient Evidence — Draft Refused')}
                  </span>
                </div>

              </div>

              <p className="text-[14.5px] leading-[1.65] text-[var(--page-fg)]">
                {grounded
                  ? translated.rebuttal
                  : 'No verified fact-check in the corpus sufficiently rebuts this claim yet. Add a relevant source in Evidence Review before generating a correction.'}
              </p>
            </div>
          </div>
        )}
      </TranslatePanel>

      {/* Middle Row: Evidence Used + Human Review & Release Workflow */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Evidence actually used for THIS claim */}
        <div className="lg:col-span-7 premium-card p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[14.5px] font-semibold text-[var(--page-fg)]">{tr('Evidence used')}</h3>
              <span className="px-2 py-0.5 rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11px] font-mono-code text-[var(--text-muted)]">
                {sources.length} {tr('used')}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Fact-checks gathered for this claim (live, in its own language, plus the closest documents
              already in the store). The drafter relies strictly on these verified sources.
            </p>

            {sources.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)] bg-[var(--bg-sunken)] rounded-xl border border-[var(--border-subtle)]">
                No evidence has been matched to this claim yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[280px] overflow-y-auto pr-1">
                {sources.map((src) => {
                  const type = sourceTypeOf({ id: src.id, text: '', source_type: src.sourceType });
                  const link = /^https?:\/\//i.test(src.url) ? src.url : '';
                  const when = formatWhen(src.publishDate);
                  return (
                    <div
                      key={src.id}
                      className="rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-3.5"
                    >
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] border border-[var(--accent-primary)]/30">
                          {src.organization}
                        </span>
                        <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border border-[var(--border-subtle)] text-[var(--text-muted)]">
                          {SOURCE_TYPE_LABEL[type]}
                        </span>
                        {src.kind === 'news' && (
                          <span className="text-[10px] font-mono-code uppercase text-[var(--text-muted)]">news report</span>
                        )}
                        {src.kind === 'fact_check' && (
                          <span className="text-[10px] font-mono-code uppercase text-[var(--text-muted)]">fact-check</span>
                        )}
                      </div>
                      <p className="text-[13px] text-[var(--page-fg)]">{tr(src.keyEvidenceQuote)}</p>
                      {(link || when) && (
                        <div className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-[var(--text-muted)]">
                          {link && (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
                            >
                              Read source <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {when && <span>Published {when}</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {onRefreshClaimEvidence && (
            <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={findState.busy}
                onClick={async () => {
                  setFindState({ busy: true, message: 'Searching fact-checker sources…' });
                  const result = await onRefreshClaimEvidence(currentIncident.id);
                  setFindState({
                    busy: false,
                    message: result ? describeRefresh(result) : 'Could not search for evidence (backend unavailable).',
                  });
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] disabled:opacity-60 cursor-pointer"
              >
                {findState.busy ? 'Searching…' : 'Find live evidence & redraft'}
              </button>
              {findState.message && (
                <span className="text-xs text-[var(--text-muted)]" aria-live="polite">{findState.message}</span>
              )}
            </div>
          )}
        </div>

        {/* Right: Stacked Human Review & Release Controls */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Human review decision */}
          <div className="premium-card p-5 flex-1 flex flex-col justify-between">
            <div>
              <h3 className="text-[14.5px] font-semibold text-[var(--page-fg)] mb-1">{tr('Human review')}</h3>
              <p className="text-xs text-[var(--text-muted)] mb-3.5">
                {tr('Decisions are written to Neo4j as a Review node plus an audit event.')}
              </p>
            </div>
            {decided ? (
              <div className={`text-sm font-semibold ${review === 'approved' ? 'text-[var(--accent-primary)]' : 'text-rose-600 dark:text-rose-400'}`}>
                {review === 'approved' ? tr('Approved') : tr('Rejected')}
                {currentIncident.humanReview?.reviewedAt ? (
                  <span className="text-[var(--text-muted)] font-normal"> · {currentIncident.humanReview.reviewedAt}</span>
                ) : null}
              </div>
            ) : !canEdit ? (
              <div className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-400 inline-block">
                {tr('View only permission — approve or reject actions are disabled.')}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleReviewDecision(currentIncident.id, true)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] cursor-pointer"
                >
                  {tr('Approve')}
                </button>
                <button
                  type="button"
                  onClick={() => handleReviewDecision(currentIncident.id, false)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-500/12 border border-rose-500/40 text-rose-600 dark:text-rose-400 cursor-pointer"
                >
                  {tr('Reject')}
                </button>
              </div>
            )}
          </div>

          {/* Release / export: only after a reviewer has approved */}
          <div className="premium-card p-5 flex-1 flex flex-col justify-between">
            <div>
              <h3 className="text-[14.5px] font-semibold text-[var(--page-fg)] mb-1">{tr('Release')}</h3>
              <p className="text-xs text-[var(--text-muted)] mb-3.5">
                Download the detailed report, create a shareable image card, or record a release decision once approved.
              </p>
            </div>

            <div>
              {!grounded ? (
                <p className="text-xs text-[var(--text-muted)] bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2.5">
                  Nothing to release — no counter-narrative was generated for this claim.
                </p>
              ) : review !== 'approved' ? (
                <p className="text-xs text-amber-700/90 dark:text-amber-400/90 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2.5">
                  Approve this counter-narrative above before releasing it.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadReport}
                    disabled={pdfBusy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/55 text-[var(--page-fg)] cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                  >
                    {pdfBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-primary)]" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    )}
                    {pdfBusy ? tr('Preparing PDF…') : tr('Detailed report (PDF)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/55 text-[var(--page-fg)] cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    {tr('Shareable image card')}
                  </button>
                  <button
                    type="button"
                    onClick={publish}
                    disabled={publishState === 'sending' || publishState === 'done'}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] disabled:opacity-50 cursor-pointer"
                  >
                    {publishState === 'sending' ? 'Recording…' : publishState === 'done' ? 'Release recorded' : 'Publish'}
                  </button>
                  {pdfError && (
                    <p className="basis-full text-xs text-rose-600 dark:text-rose-400" role="alert">
                      {pdfError}
                    </p>
                  )}
                </div>
              )}

              {trail.some((e) => e.action === 'narrative_published') && publishState !== 'done' && (
                <p className="text-xs text-[var(--accent-primary)] mt-2.5">Already released — see the audit trail below.</p>
              )}
              {publishState === 'error' && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-2.5">Could not record the release — the backend was unreachable.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Audit trail, full width */}
      <div className="premium-card p-5 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-[15.5px] font-semibold text-[var(--page-fg)]">{tr('Audit trail')}</h3>
            <p className="text-xs text-[var(--text-muted)]">
              {trail.length} {tr('events recorded in Neo4j.')}
            </p>
          </div>
          <AuditChainBadge claimId={currentIncident.id} />
        </div>

        {trail.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)] py-4">{tr('No audit events for this claim.')}</p>
        ) : (
          <div className="max-h-[560px] overflow-y-auto pl-3 pr-2">
          <div className="space-y-5 border-l border-[var(--accent-primary)]/30 pl-6 ml-1.5">
            {trail.map((step, i) => (
              <div key={i} className="relative">
                <span className="absolute -left-[31px] top-1.5 w-3 h-3 rounded-full bg-[var(--accent-primary)] ring-4 ring-[var(--accent-tint)]" />
                <div className="text-[11.5px] font-mono-code text-[var(--text-muted)]">
                  {step.timestamp?.replace('T', ' ').slice(0, 19) || '—'}
                </div>
                <div className="text-[14.5px] text-[var(--page-fg)] font-semibold">
                  {tr(ACTION_LABEL[step.action] || step.action)}
                </div>
                <div className="text-[13px] text-[var(--text-muted)] leading-relaxed">
                  {AGENT_FOR[step.action] ? `${tr(AGENT_FOR[step.action])} · ` : ''}
                  {tr(step.details)}
                </div>
              </div>
            ))}
          </div>
          </div>
        )}
      </div>

      {shareOpen && grounded && (
        <ShareCardModal incident={currentIncident} onClose={() => setShareOpen(false)} onReport={downloadReport} />
      )}

      {/* Publish confirmation: states plainly that nothing left the system */}
      {publishState === 'done' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--page-fg)]">Release recorded</h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono-code">
                  {publishedAt.slice(0, 19).replace('T', ' ')} · channel: internal_register
                </p>
              </div>
            </div>

            <p className="text-sm text-[var(--page-fg)]">
              The decision to release this counter-narrative has been written to Neo4j and added to the claim's
              audit trail.
            </p>

            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
              <span className="font-bold">Nothing was sent anywhere.</span> No submission was made to PIB Fact
              Check, Sanchar Saathi, any platform, or any other external body — that outbound channel is
              deliberately not wired up. Use the detailed report or the image card and submit it yourself if you want it to reach
              someone.
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={downloadReport}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[var(--page-fg)] cursor-pointer"
              >
                Detailed report (PDF)
              </button>
              <button
                type="button"
                onClick={() => setPublishState('idle')}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Preview of the image card with download, share and copy actions. */
const ShareCardModal: React.FC<{
  incident: IncidentClaim;
  onClose: () => void;
  onReport: () => void;
}> = ({ incident, onClose, onReport }) => {
  const [url, setUrl] = useState('');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    setUrl('');
    setBlob(null);
    setFailed(false);
    renderShareCard(incident)
      .then(canvasToBlob)
      .then((b) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(b);
        setBlob(b);
        setUrl(objectUrl);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [incident]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const download = () => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = cardFileName(incident);
    a.click();
  };

  const canShareFiles = (() => {
    if (!blob || typeof navigator === 'undefined' || !navigator.canShare) return false;
    try {
      return navigator.canShare({ files: [new File([blob], cardFileName(incident), { type: 'image/png' })] });
    } catch {
      return false;
    }
  })();

  const share = async () => {
    if (!blob) return;
    try {
      await navigator.share({
        files: [new File([blob], cardFileName(incident), { type: 'image/png' })],
        title: `TruthLens fact-check ${counterNarrativeId(incident)}`,
        text: `Fact-check: “${incident.claimText.slice(0, 120)}”`,
      });
    } catch {
      /* the person closed the share sheet */
    }
  };

  const copyImage = async () => {
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setNote('Image copied');
    } catch {
      setNote('Copying images is not supported here. Use Download instead.');
    }
    window.setTimeout(() => setNote(''), 2200);
  };

  const btn =
    'inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-50';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Shareable image card"
      onClick={onClose}
    >
      <div
        className="relative bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-hidden shadow-2xl flex flex-col md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 z-10 p-1.5 rounded-lg bg-[var(--bg-surface)]/90 border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="md:w-[46%] bg-[var(--bg-sunken)] p-4 flex items-center justify-center overflow-auto">
          {url ? (
            <img src={url} alt="Fact-check card preview" className="w-full h-auto rounded-xl shadow-lg border border-[var(--border-subtle)]" />
          ) : failed ? (
            <p className="text-xs text-rose-600 dark:text-rose-400 p-6 text-center">Could not draw the card.</p>
          ) : (
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] p-10">
              <Loader2 className="w-4 h-4 animate-spin" /> Drawing the card…
            </div>
          )}
        </div>

        <div className="flex-1 p-6 flex flex-col justify-center gap-4">
          <div>
            <h3 className="text-[17px] font-semibold text-[var(--page-fg)]">Shareable image card</h3>
            <p className="text-[13px] text-[var(--text-muted)] mt-1 leading-relaxed">
              One image with the claim, the verdict, the evidence it was checked against, the counter narrative and a
              reference ID ({counterNarrativeId(incident)}).
            </p>
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={download}
              disabled={!url}
              className={`${btn} bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] border-transparent text-[var(--accent-fg)]`}
            >
              <Download className="w-3.5 h-3.5" /> Download image (PNG)
            </button>
            {canShareFiles && (
              <button
                type="button"
                onClick={share}
                className={`${btn} bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[var(--accent-primary)]/55`}
              >
                <Share2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> Share…
              </button>
            )}
            <button
              type="button"
              onClick={copyImage}
              disabled={!blob}
              className={`${btn} bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[var(--accent-primary)]/55`}
            >
              <Copy className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> Copy image
            </button>
            <button
              type="button"
              onClick={onReport}
              className={`${btn} bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[var(--accent-primary)]/55`}
            >
              <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> Detailed report (PDF)
            </button>
          </div>
          {note && (
            <p className="text-xs text-[var(--accent-primary)] inline-flex items-center gap-1" aria-live="polite">
              <Check className="w-3.5 h-3.5" /> {note}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
