import React, { useMemo, useState } from 'react';
import {
  FileCheck2,
  PlusCircle,
  Check,
  X,
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  ClaimDomain,
  DOMAIN_LABELS,
  IncidentClaim,
  MainAppPage,
} from '../types';
import { severityOf } from '../lib/ui';
import { GlassMagnifier3D } from '../components/GlassIcons3D';

export interface EvidenceDoc {
  id: string;
  text: string;
  publisher?: string;
  domain?: ClaimDomain;
  used_by?: Array<{ id: string; claim: string; category: string }>;
}

export interface EvidenceStore {
  count: number;
  documents: EvidenceDoc[];
}

interface EvidenceReviewPageProps {
  evidenceStore: EvidenceStore;
  handleAddEvidence: (text: string) => void;
  incidents: IncidentClaim[];
  currentIncident?: IncidentClaim;
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
  handleReviewDecision: (id: string, approved: boolean) => void;
  searchQuery?: string;
}

export const EvidenceReviewPage: React.FC<EvidenceReviewPageProps> = ({
  evidenceStore,
  handleAddEvidence,
  incidents,
  currentIncident,
  setCurrentIncidentId,
  setPage,
  handleReviewDecision,
  searchQuery = '',
}) => {
  const [viewMode, setViewMode] = useState<'all' | 'matched'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showIndexDrawer, setShowIndexDrawer] = useState(false);
  const [draft, setDraft] = useState('');

  const activeClaim = currentIncident ?? incidents[0];

  const docs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (evidenceStore.documents ?? []).filter((doc) => {
      if (viewMode === 'matched' && activeClaim) {
        const linked = (doc.used_by ?? []).some((u) => u.id === activeClaim.id);
        const ragMatched = (activeClaim.ragDrafter?.sources ?? []).some(
          (s) =>
            doc.text.toLowerCase().includes((s.keyEvidenceQuote || '').slice(0, 28).toLowerCase()) ||
            doc.publisher?.toLowerCase() === s.organization.toLowerCase(),
        );
        if (!linked && !ragMatched) return false;
      }
      if (q) {
        const hit =
          doc.text.toLowerCase().includes(q) ||
          (doc.publisher ?? '').toLowerCase().includes(q) ||
          (doc.domain ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [evidenceStore.documents, viewMode, activeClaim, searchQuery]);

  const submitNewFactCheck = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    handleAddEvidence(cleaned);
    setDraft('');
    setShowIndexDrawer(false);
  };

  const sev = severityOf(activeClaim);
  const sevBadge =
    sev === 'critical' || sev === 'high'
      ? 'bg-rose-500/18 text-rose-400 border-rose-500/40'
      : sev === 'medium'
      ? 'bg-amber-500/18 text-amber-400 border-amber-500/40'
      : 'bg-[#14E6B8]/18 text-[#14E6B8] border-[#14E6B8]/40';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            Evidence Review
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            Review and verify evidence retrieved for the claims
          </p>
        </div>

        {incidents.length > 1 && activeClaim && (
          <div className="relative">
            <select
              value={activeClaim.id}
              onChange={(e) => setCurrentIncidentId(e.target.value)}
              aria-label="Select claim to review evidence"
              className="appearance-none max-w-[320px] pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[#14E6B8]/50 cursor-pointer truncate"
            >
              {incidents.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id}: {c.claimText.slice(0, 50)}...
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        )}
      </div>

      {/* Exact 2-Column Layout matching Reference Image 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Selected Claim Card + 3D Magnifier Illustration */}
        <div className="lg:col-span-5 premium-card p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium text-[var(--text-muted)]">Claim</span>
              {activeClaim && (
                <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                  {activeClaim.id}
                </span>
              )}
            </div>

            {activeClaim ? (
              <>
                <h2 className="text-[17px] font-semibold leading-snug text-[var(--page-fg)]">
                  “{activeClaim.claimText}”
                </h2>

                <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-semibold border capitalize ${sevBadge}`}
                  >
                    {sev}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    Confidence:{' '}
                    <strong className="font-mono-code text-[var(--page-fg)]">
                      {((activeClaim.detector?.confidence ?? 0) / 100).toFixed(2)}
                    </strong>
                  </span>
                </div>

                {/* Human-in-the-loop Gate */}
                <div className="pt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleReviewDecision(activeClaim.id, true)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      activeClaim.humanReview?.status === 'approved'
                        ? 'bg-[#14E6B8] text-[#04211A]'
                        : 'bg-[#14E6B8]/15 border border-[#14E6B8]/40 text-[#14E6B8] hover:bg-[#14E6B8]/25'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {activeClaim.humanReview?.status === 'approved' ? 'Approved' : 'Approve'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleReviewDecision(activeClaim.id, false)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      activeClaim.humanReview?.status === 'rejected'
                        ? 'bg-rose-500 text-white'
                        : 'bg-rose-500/10 border border-rose-500/35 text-rose-400 hover:bg-rose-500/20'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>
                      {activeClaim.humanReview?.status === 'rejected' ? 'Rejected' : 'Reject'}
                    </span>
                  </button>
                </div>
              </>
            ) : (
              <div className="py-4 text-sm text-[var(--text-muted)]">
                No active claims queued yet. You can index or browse fact-checks in the corpus on the right.
              </div>
            )}
          </div>

          {/* 3D Glass Document & Magnifier Illustration */}
          <div className="pt-2 flex justify-center">
            <GlassMagnifier3D className="w-52 h-40" />
          </div>
        </div>

        {/* Right Column: Retrieved Evidence Cards Stack */}
        <div className="lg:col-span-7 premium-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)]">
              Retrieved Evidence ({docs.length})
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('all')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    viewMode === 'all'
                      ? 'bg-[#14E6B8] text-[#04211A] font-semibold'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  All ({evidenceStore.documents?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('matched')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    viewMode === 'matched'
                      ? 'bg-[#14E6B8] text-[#04211A] font-semibold'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  Claim
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowIndexDrawer((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-[#14E6B8]/15 border border-[#14E6B8]/40 text-[#14E6B8] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-[#14E6B8]/25"
              >
                <PlusCircle className="w-3 h-3" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Expandable ChromaDB Indexer */}
          {showIndexDrawer && (
            <form
              onSubmit={submitNewFactCheck}
              className="p-3 rounded-xl bg-[var(--bg-sunken)] border border-[#14E6B8]/35 flex gap-2"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Paste verified publisher statement to index in ChromaDB..."
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[#14E6B8]/55 focus:outline-none text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                className="px-3.5 py-1.5 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] disabled:opacity-45 text-[#04211A] text-xs font-semibold shrink-0 cursor-pointer"
              >
                Index
              </button>
            </form>
          )}

          {/* Evidence Stack */}
          {docs.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)]">
              No indexed evidence documents match the current filter.
            </div>
          ) : (
            <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
              {docs.slice(0, 30).map((doc) => {
                const isOpen = expandedId === doc.id;
                const usedCount = doc.used_by?.length ?? 0;
                return (
                  <div
                    key={doc.id}
                    className="rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/40 transition-colors p-4"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#14E6B8]/12 border border-[#14E6B8]/30 flex items-center justify-center shrink-0 mt-0.5">
                          <FileCheck2 className="w-4 h-4 text-[#14E6B8]" />
                        </div>
                        <div className="min-w-0">
                          <p
                            className={`text-[13.5px] font-medium text-[var(--page-fg)] leading-snug ${
                              isOpen ? '' : 'line-clamp-2'
                            }`}
                          >
                            {doc.text}
                          </p>
                          <div className="text-[11.5px] text-[var(--text-muted)] mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>{doc.publisher || 'Verified Publisher'}</span>
                            {doc.domain && (
                              <span>· {DOMAIN_LABELS[doc.domain] ?? doc.domain}</span>
                            )}
                            {usedCount > 0 && (
                              <span className="text-[#14E6B8] font-medium">
                                · Rebuts {usedCount} claim{usedCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : doc.id)}
                        className="px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/50 text-xs font-medium text-[var(--page-fg)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>{isOpen ? 'Hide' : 'View'}</span>
                        {isOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {isOpen && doc.used_by && doc.used_by.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-[var(--border-subtle)] space-y-1.5">
                        <div className="text-[11px] font-mono-code uppercase tracking-wider text-[var(--text-muted)]">
                          Linked Claims Rebutted
                        </div>
                        {doc.used_by.map((refClaim) => (
                          <button
                            key={refClaim.id}
                            type="button"
                            onClick={() => {
                              setCurrentIncidentId(refClaim.id);
                              setPage('investigation');
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/45 text-xs text-[var(--page-fg)] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="truncate">“{refClaim.claim}”</span>
                            <ArrowRight className="w-3.5 h-3.5 text-[#14E6B8] shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
