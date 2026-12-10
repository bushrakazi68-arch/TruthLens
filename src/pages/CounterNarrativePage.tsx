import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Copy,
  Check,
  Edit3,
  ChevronDown,
} from 'lucide-react';
import { DOMAIN_LABELS, IncidentClaim, MainAppPage } from '../types';
import { claimRelativeAge, severityOf } from '../lib/ui';
import { AuditChainBadge } from '../components/AuditChainBadge';
import { TranslatePanel } from '../components/TranslatePanel';
import { GlassShieldPedestal3D } from '../components/GlassIcons3D';
import { useLanguage } from '../context/LanguageContext';
import { EvidenceRefreshResult, SOURCE_TYPE_LABEL, describeRefresh, formatWhen, sourceTypeOf } from '../lib/evidence';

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
  setPage?: (p: MainAppPage) => void;
}

type VariantTab = 'full' | 'social' | 'note';

export const CounterNarrativePage: React.FC<CounterNarrativePageProps> = ({
  currentIncident,
  incidents = [],
  setCurrentIncidentId,
  handleReviewDecision,
  onRefreshClaimEvidence,
  setPage,
}) => {
  const { tr } = useLanguage();
  const [variant, setVariant] = useState<VariantTab>('full');
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState('');
  const [copied, setCopied] = useState(false);
  const [publishState, setPublishState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [publishedAt, setPublishedAt] = useState('');
  const [findState, setFindState] = useState<{ busy: boolean; message: string }>({ busy: false, message: '' });

  const counter = currentIncident?.ragDrafter?.counterNarrative;
  const sources = currentIncident?.ragDrafter?.sources ?? [];
  const grounded = Boolean(counter?.ragConstraintPassed && sources.length > 0);

  const baseRebuttal =
    variant === 'social'
      ? counter?.variants?.socialReply ?? counter?.fullRebuttal ?? ''
      : variant === 'note'
      ? counter?.variants?.communityNote ?? counter?.fullRebuttal ?? ''
      : counter?.fullRebuttal ?? '';

  useEffect(() => {
    setEditedText(baseRebuttal);
    setIsEditing(false);
    setPublishState('idle');
    setFindState({ busy: false, message: '' });
  }, [currentIncident?.id, variant, baseRebuttal]);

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
              className="px-4 py-2 rounded-lg bg-[#14E6B8] text-[#04211A] text-xs font-semibold cursor-pointer"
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
      ? 'bg-rose-500/18 text-rose-400 border-rose-500/40'
      : sev === 'medium'
      ? 'bg-amber-500/18 text-amber-400 border-amber-500/40'
      : 'bg-[#14E6B8]/18 text-[#14E6B8] border-[#14E6B8]/40';

  const activeText = editedText || baseRebuttal;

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

  /** Plain-text report: claim, verdict, rebuttal, evidence and audit trail. */
  const buildReport = (inc: IncidentClaim) => {
    const d = inc.detector;
    const srcs = inc.ragDrafter?.sources || [];
    return [
      'COUNTER-NARRATIVE REPORT',
      '='.repeat(62),
      `Claim ID  : ${inc.id}`,
      `Domain    : ${DOMAIN_LABELS[inc.category] ?? inc.category}`,
      `Generated : ${new Date().toISOString()}`,
      '',
      'CLAIM',
      '-'.repeat(62),
      inc.claimText,
      '',
      'ASSESSMENT',
      '-'.repeat(62),
      `Severity   : ${d?.severity ?? 'n/a'}`,
      `Confidence : ${d?.confidence ?? 'n/a'}%`,
      `Reasoning  : ${d?.reasoning ?? 'n/a'}`,
      d?.manipulationTechniques?.length
        ? `Techniques : ${d.manipulationTechniques.join(', ')}`
        : 'Techniques : none recorded',
      '',
      'ORIGIN',
      '-'.repeat(62),
      inc.origin?.summary || 'No provenance recorded.',
      '',
      'COUNTER-NARRATIVE',
      '-'.repeat(62),
      activeText || 'Not generated - no supporting evidence retrieved.',
      '',
      `EVIDENCE USED (${srcs.length})`,
      '-'.repeat(62),
      ...(srcs.length ? srcs.map((x, i) => `[${i + 1}] ${x.keyEvidenceQuote}${x.url ? ` <${x.url}>` : ''}`) : ['None.']),
      '',
      'AUDIT TRAIL',
      '-'.repeat(62),
      ...(inc.auditTrail || []).map((e) => `${e.timestamp?.slice(0, 19) ?? ''}  ${e.action}  ${e.details}`),
      '',
      '-'.repeat(62),
      'Generated by TruthLens. Machine-assisted analysis, reviewed by a human.',
      'Not an official fact-check. Verify independently before redistribution.',
    ].join('\n');
  };

  const downloadReport = () => {
    const blob = new Blob([buildReport(currentIncident)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `counter-narrative-${currentIncident.id}.txt`;
    a.click();
    URL.revokeObjectURL(url);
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
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            {tr('Counter Narrative')}
          </h1>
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
                className="appearance-none max-w-[300px] pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer truncate"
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
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize ${sevBadge}`}
                >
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
                  ? 'border-[#14E6B8]/45 bg-[#14E6B8]/[0.03]'
                  : 'border-amber-500/45 bg-amber-500/[0.04]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[#14E6B8]">
                  {grounded ? (
                    <CheckCircle2 className="w-4 h-4 text-[#14E6B8]" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  )}
                  <span className={grounded ? 'text-[#14E6B8]' : 'text-amber-400'}>
                    {grounded
                      ? tr('Generated Counter Narrative')
                      : tr('Insufficient Evidence — Draft Refused')}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-0.5">
                    {(
                      [
                        ['full', 'Brief'],
                        ['social', 'Social'],
                        ['note', 'Note'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setVariant(id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                          variant === id
                            ? 'bg-[#14E6B8] text-[#04211A] font-semibold'
                            : 'text-[var(--text-muted)] hover:text-[var(--page-fg)]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {grounded && (
                    <button
                      type="button"
                      onClick={() => setIsEditing((v) => !v)}
                      className="p-1.5 rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer"
                      title={isEditing ? 'Done editing' : 'Edit the text'}
                      aria-label={isEditing ? 'Done editing' : 'Edit the text'}
                    >
                      {isEditing ? <Check className="w-3.5 h-3.5 text-[#14E6B8]" /> : <Edit3 className="w-3.5 h-3.5" />}
                    </button>
                  )}

                  {grounded && (
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="p-1.5 rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer"
                      title="Copy correction"
                      aria-label="Copy correction"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5 text-[#14E6B8]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {isEditing ? (
                <textarea
                  value={editedText}
                  onChange={(e) => setEditedText(e.target.value)}
                  rows={5}
                  className="w-full rounded-lg bg-[var(--bg-sunken)] border border-[#14E6B8]/50 p-3 text-sm text-[var(--page-fg)] focus:outline-none leading-relaxed"
                />
              ) : (
                <p className="text-[14.5px] leading-[1.65] text-[var(--page-fg)]">
                  {grounded
                    ? translated.rebuttal
                    : 'No verified fact-check in the corpus sufficiently rebuts this claim yet. Add a relevant source in Evidence Review before generating a correction.'}
                </p>
              )}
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
                        <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-[#14E6B8]/12 text-[#14E6B8] border border-[#14E6B8]/30">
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
                              className="text-[#14E6B8] hover:underline inline-flex items-center gap-1"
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
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] disabled:opacity-60 cursor-pointer"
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
              <div className={`text-sm font-semibold ${review === 'approved' ? 'text-[#14E6B8]' : 'text-rose-400'}`}>
                {review === 'approved' ? tr('Approved') : tr('Rejected')}
                {currentIncident.humanReview?.reviewedAt ? (
                  <span className="text-[var(--text-muted)] font-normal"> · {currentIncident.humanReview.reviewedAt}</span>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleReviewDecision(currentIncident.id, true)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] cursor-pointer"
                >
                  {tr('Approve')}
                </button>
                <button
                  type="button"
                  onClick={() => handleReviewDecision(currentIncident.id, false)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-500/12 border border-rose-500/40 text-rose-400 cursor-pointer"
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
                Export the full report, or record a release decision once approved.
              </p>
            </div>

            <div>
              {!grounded ? (
                <p className="text-xs text-[var(--text-muted)] bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2.5">
                  Nothing to release — no counter-narrative was generated for this claim.
                </p>
              ) : review !== 'approved' ? (
                <p className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2.5">
                  Approve this counter-narrative above before releasing it.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadReport}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--page-fg)] cursor-pointer"
                  >
                    Download (.txt)
                  </button>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--page-fg)] cursor-pointer"
                  >
                    {copied ? 'Copied' : 'Copy text'}
                  </button>
                  <button
                    type="button"
                    onClick={publish}
                    disabled={publishState === 'sending' || publishState === 'done'}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] disabled:opacity-50 cursor-pointer"
                  >
                    {publishState === 'sending' ? 'Recording…' : publishState === 'done' ? 'Release recorded' : 'Publish'}
                  </button>
                </div>
              )}

              {trail.some((e) => e.action === 'narrative_published') && publishState !== 'done' && (
                <p className="text-xs text-[#14E6B8] mt-2.5">Already released — see the audit trail below.</p>
              )}
              {publishState === 'error' && (
                <p className="text-xs text-rose-400 mt-2.5">Could not record the release — the backend was unreachable.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Neo4j Audit Trail + Containment Protection Shield */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8 premium-card p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-[14.5px] font-semibold text-[var(--page-fg)]">{tr('Audit trail')}</h3>
              <p className="text-xs text-[var(--text-muted)]">
                {trail.length} {tr('events recorded in Neo4j.')}
              </p>
            </div>
            <AuditChainBadge claimId={currentIncident.id} />
          </div>

          {trail.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] py-4">{tr('No audit events for this claim.')}</p>
          ) : (
            <div className="space-y-4 border-l border-[#14E6B8]/30 pl-5 ml-2 max-h-[290px] overflow-y-auto pr-2">
              {trail.map((step, i) => (
                <div key={i} className="relative">
                  <span className="absolute -left-[27px] top-1.5 w-2.5 h-2.5 rounded-full bg-[#14E6B8]" />
                  <div className="text-[11px] font-mono-code text-[var(--text-muted)]">
                    {step.timestamp?.replace('T', ' ').slice(0, 19) || '—'}
                  </div>
                  <div className="text-sm text-[var(--page-fg)] font-semibold">
                    {tr(ACTION_LABEL[step.action] || step.action)}
                  </div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {AGENT_FOR[step.action] ? `${tr(AGENT_FOR[step.action])} · ` : ''}
                    {tr(step.details)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom-Right: Framed Containment Verification Shield */}
        <div className="lg:col-span-4 premium-card p-5 flex flex-col items-center justify-between text-center">
          <div className="w-full flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--page-fg)]">{tr('Containment Integrity')}</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
                grounded && review === 'approved'
                  ? 'bg-[#14E6B8]/12 text-[#14E6B8] border-[#14E6B8]/35'
                  : grounded
                  ? 'bg-cyan-500/12 text-cyan-400 border-cyan-500/35'
                  : 'bg-amber-500/12 text-amber-400 border-amber-500/35'
              }`}
            >
              {grounded && review === 'approved'
                ? tr('Ready')
                : grounded
                ? tr('Pending Review')
                : tr('Needs Evidence')}
            </span>
          </div>

          <div className="my-2 flex items-center justify-center">
            <GlassShieldPedestal3D className="w-44 h-40" />
          </div>

          <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 w-full">
            {grounded
              ? tr('Draft grounded against retrieved fact-checks and linked in the SHA-256 Neo4j ledger.')
              : tr('Publication remains blocked until matching counter-evidence is verified.')}
          </p>
        </div>
      </div>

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

            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-400">
              <span className="font-bold">Nothing was sent anywhere.</span> No submission was made to PIB Fact
              Check, Sanchar Saathi, any platform, or any other external body — that outbound channel is
              deliberately not wired up. Use “Download report” and submit it yourself if you want it to reach
              someone.
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={downloadReport}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[var(--page-fg)] cursor-pointer"
              >
                Download report
              </button>
              <button
                type="button"
                onClick={() => setPublishState('idle')}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#14E6B8] text-[#04211A] cursor-pointer"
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
