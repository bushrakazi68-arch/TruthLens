import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Copy,
  Check,
  Edit3,
  ChevronDown,
  Send,
} from 'lucide-react';
import { IncidentClaim, MainAppPage } from '../types';
import { severityOf } from '../lib/ui';
import { AuditChainBadge } from '../components/AuditChainBadge';
import { TranslatePanel } from '../components/TranslatePanel';
import { GlassShieldPedestal3D } from '../components/GlassIcons3D';

interface CounterNarrativePageProps {
  currentIncident?: IncidentClaim;
  incidents?: IncidentClaim[];
  setCurrentIncidentId?: (id: string) => void;
  handleReviewDecision: (id: string, approved: boolean) => void;
  setPage?: (p: MainAppPage) => void;
}

type VariantTab = 'full' | 'social' | 'note';

export const CounterNarrativePage: React.FC<CounterNarrativePageProps> = ({
  currentIncident,
  incidents = [],
  setCurrentIncidentId,
  handleReviewDecision,
  setPage,
}) => {
  const [variant, setVariant] = useState<VariantTab>('full');
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState('');
  const [copied, setCopied] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState<string | null>(null);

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
    setPublishFeedback(null);
  }, [currentIncident?.id, variant, baseRebuttal]);

  if (!currentIncident) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            Counter Narrative
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            Generate and review evidence-based corrections
          </p>
        </div>
        <div className="premium-card p-10 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            Select a claim from Live Claims to inspect or publish its evidence-grounded counter narrative.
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

  const handlePublish = async () => {
    if (!grounded || isPublishing) return;
    setIsPublishing(true);
    setPublishFeedback(null);
    try {
      const res = await fetch(
        `/api/claims/${encodeURIComponent(currentIncident.id)}/publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel: 'internal_register' }),
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setPublishFeedback(
        data?.ok
          ? `Correction published to internal register (${data.published_at ?? 'recorded'})`
          : 'Correction logged.',
      );
      handleReviewDecision(currentIncident.id, true);
    } catch {
      setPublishFeedback('Unable to publish — confirm FastAPI backend is reachable.');
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            Counter Narrative
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            Generate and review evidence-based corrections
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
                    {c.id}: {c.claimText.slice(0, 48)}...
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
                  Original Claim
                </div>
                <h2 className="text-[17px] font-semibold leading-snug text-[var(--page-fg)]">
                  “{translated.claim}”
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[var(--border-subtle)]">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize ${sevBadge}`}
                >
                  {sev}
                </span>
                <span className="text-[12.5px] text-[var(--text-muted)]">
                  Confidence:{' '}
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
                      ? 'Generated Counter Narrative'
                      : 'Insufficient Evidence — Draft Refused'}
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

      {/* Bottom Layout matching Reference Image 2: Sources + Action Buttons on Left, 3D Shield on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-8 space-y-4">
          <div className="premium-card p-5 space-y-3.5">
            <h3 className="text-[14px] font-semibold text-[var(--page-fg)]">
              Sources ({sources.length})
            </h3>

            {sources.length === 0 ? (
              <div className="py-5 text-center text-xs text-[var(--text-muted)] bg-[var(--bg-sunken)] rounded-xl border border-[var(--border-subtle)]">
                No grounded citations linked yet. Add a relevant source in Evidence Review.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {sources.slice(0, 3).map((src) => {
                  const isExternal = src.url?.startsWith('http');
                  return (
                    <div
                      key={src.id}
                      className="rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-3.5 flex flex-col justify-between gap-2"
                    >
                      <div>
                        <div className="text-[12.5px] font-semibold text-[var(--page-fg)] line-clamp-2">
                          {src.title || src.organization}
                        </div>
                        <div className="text-[11px] font-mono-code text-[var(--text-muted)] mt-1">
                          {src.organization} · {src.verificationRating}
                        </div>
                      </div>

                      {isExternal ? (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-mono-code text-[#14E6B8] hover:underline inline-flex items-center gap-1 truncate"
                        >
                          <span className="truncate">{src.url.replace(/^https?:\/\//, '')}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-[11px] font-mono-code text-[var(--text-muted)]">
                          Relevance: {src.relevanceScore}%
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3 Primary Action Buttons matching Reference Image 2 */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setIsEditing((v) => !v)}
              className="px-5 py-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[13px] font-medium text-[var(--page-fg)] inline-flex items-center gap-2 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{isEditing ? 'Done' : 'Edit'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleReviewDecision(currentIncident.id, true)}
              className={`px-5 py-2.5 rounded-lg border text-[13px] font-medium cursor-pointer ${
                currentIncident.humanReview?.status === 'approved'
                  ? 'bg-[#14E6B8]/18 border-[#14E6B8]/50 text-[#14E6B8]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[#14E6B8]/40'
              }`}
            >
              {currentIncident.humanReview?.status === 'approved' ? 'Approved' : 'Send for Review'}
            </button>

            <button
              type="button"
              onClick={handlePublish}
              disabled={!grounded || isPublishing}
              className="ml-auto px-6 py-2.5 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] disabled:opacity-40 text-[#04211A] text-[13px] font-semibold inline-flex items-center gap-2 shadow-[0_0_22px_-6px_rgba(20,230,184,0.5)] transition-all cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isPublishing ? 'Publishing...' : 'Publish Correction'}</span>
            </button>
          </div>

          {publishFeedback && (
            <div className="px-4 py-2.5 rounded-xl bg-[#14E6B8]/12 border border-[#14E6B8]/35 text-xs font-medium text-[#14E6B8]">
              {publishFeedback}
            </div>
          )}
        </div>

        {/* Right: 3D Illuminated Shield Pedestal */}
        <div className="lg:col-span-4 flex items-center justify-center py-2">
          <GlassShieldPedestal3D className="w-48 h-44" />
        </div>
      </div>
    </div>
  );
};
