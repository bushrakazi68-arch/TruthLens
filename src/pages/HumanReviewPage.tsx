import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ExternalLink,
  FileText,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ThumbsUp,
} from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { useLanguage } from '../context/LanguageContext';
import { formatReach, severityOf, severityTone } from '../lib/ui';
import { AlertTriangle, Info } from 'lucide-react';
import { describeRefresh, type EvidenceRefreshResult } from '../lib/evidence';
import {
  AuthUser,
  ClaimDomain,
  DOMAIN_LABELS,
  DOMAIN_ORDER,
  EvidenceStanceKind,
  IncidentClaim,
  MainAppPage,
  NewsVoteKind,
  UnclaimedNewsItem,
  canEditFeature,
} from '../types';

interface HumanReviewPageProps {
  currentUser: AuthUser | null;
  incidents: IncidentClaim[];
  setCurrentIncidentId: (id: string) => void;
  setPage: (p: MainAppPage) => void;
  handleReviewDecision: (id: string, approved: boolean) => void;
  onRefreshClaimEvidence: (id: string) => Promise<EvidenceRefreshResult | null>;
}

const safeUrl = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : '');

function formatRelative(epoch?: number): string {
  if (!epoch || epoch <= 0) return 'Recently';
  const diffMin = Math.max(0, Math.round((Date.now() / 1000 - epoch) / 60));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(epoch * 1000).toLocaleDateString();
}

export const HumanReviewPage: React.FC<HumanReviewPageProps> = ({
  currentUser,
  incidents,
  setCurrentIncidentId,
  setPage,
  handleReviewDecision,
  onRefreshClaimEvidence,
}) => {
  const isReviewerRole = /\breviewer\b/i.test(currentUser?.role || '');
  const canEditHumanReview = canEditFeature(currentUser, 'human_review') && !isReviewerRole;
  const { td, tr } = useLanguage();
  const [activeTab, setActiveTab] = useState<'unclaimed' | 'pipeline'>('unclaimed');
  const [items, setItems] = useState<UnclaimedNewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unclaimed' | 'marked_claim' | 'marked_authentic'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Add new live headline/topic state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newHeadline, setNewHeadline] = useState('');
  const [newTopic, setNewTopic] = useState('');
  const [newSource, setNewSource] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [creatingNews, setCreatingNews] = useState(false);

  // Per-card voting & evidence submission state
  const [votingId, setVotingId] = useState<string | null>(null);
  const [openEvidenceFor, setOpenEvidenceFor] = useState<string | null>(null);
  const [evSummary, setEvSummary] = useState('');
  const [evUrl, setEvUrl] = useState('');
  const [evStance, setEvStance] = useState<EvidenceStanceKind>('context');
  const [evTopic, setEvTopic] = useState('');
  const [submittingEv, setSubmittingEv] = useState(false);
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null);

  // Pipeline human review state
  const [finding, setFinding] = useState<Record<string, string>>({});

  const loadItems = async (syncLive = true) => {
    setError('');
    try {
      const res = await fetch(`/api/review-queue/items?sync_live=${syncLive}`, {
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || tr('Sign in with a verified professional account to access journalist voting.'));
        setItems([]);
        return;
      }
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      setError(tr('Unable to reach TruthLens review backend.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadItems(Boolean(currentUser));
  }, [currentUser?.id]);

  const handleSyncLive = async () => {
    setSyncingLive(true);
    setError('');
    try {
      const res = await fetch('/api/review-queue/refresh-live', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || tr('Could not sync live feeds.'));
        return;
      }
      if (Array.isArray(data.items)) setItems(data.items);
    } catch {
      setError(tr('Unable to refresh live feeds.'));
    } finally {
      setSyncingLive(false);
    }
  };

  const handleCreateNews = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newHeadline.trim().length < 6) {
      setError(tr('Please enter a headline or topic (at least 6 characters).'));
      return;
    }
    setCreatingNews(true);
    try {
      const res = await fetch('/api/review-queue/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          headline: newHeadline.trim(),
          topic: newTopic.trim() || 'Live News',
          source: newSource.trim() || currentUser?.organization || 'Journalist Desk',
          url: newUrl.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || tr('Could not add unclaimed news item.'));
        return;
      }
      if (data.item) {
        setItems((prev) => [data.item, ...prev.filter((x) => x.id !== data.item.id)]);
      }
      setNewHeadline('');
      setNewTopic('');
      setNewSource('');
      setNewUrl('');
      setShowAddForm(false);
    } catch {
      setError(tr('Unable to save headline to Neo4j.'));
    } finally {
      setCreatingNews(false);
    }
  };

  const handleVote = async (newsId: string, vote: NewsVoteKind) => {
    setError('');
    setVotingId(newsId);
    try {
      const res = await fetch(`/api/review-queue/items/${encodeURIComponent(newsId)}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ vote }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || tr('Could not record your vote.'));
        return;
      }
      if (data.item) {
        setItems((prev) => prev.map((it) => (it.id === newsId ? data.item : it)));
      }
    } catch {
      setError(tr('Unable to save vote.'));
    } finally {
      setVotingId(null);
    }
  };

  const handleSubmitEvidence = async (e: React.FormEvent, newsId: string) => {
    e.preventDefault();
    setError('');
    if (evSummary.trim().length < 12) {
      setError(tr('Please provide at least 12 characters of verified findings.'));
      return;
    }
    setSubmittingEv(true);
    try {
      const res = await fetch(`/api/review-queue/items/${encodeURIComponent(newsId)}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          summary: evSummary.trim(),
          source_url: evUrl.trim(),
          stance: evStance,
          topic: evTopic.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.detail || tr('Could not submit journalist evidence.'));
        return;
      }
      if (data.item) {
        setItems((prev) => prev.map((it) => (it.id === newsId ? data.item : it)));
      }
      setEvSummary('');
      setEvUrl('');
      setEvTopic('');
      setEvStance('context');
      setOpenEvidenceFor(null);
    } catch {
      setError(tr('Unable to submit evidence.'));
    } finally {
      setSubmittingEv(false);
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return [item.headline, item.topic, item.source]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [items, statusFilter, searchTerm]);

  const adminVerifiedItems = useMemo(
    () => items.filter((item) => item.status === 'marked_claim' || item.status === 'marked_authentic'),
    [items],
  );

  const queueByDomain = useMemo(() => {
    const queue = incidents
      .filter((i) => i.humanReview.status === 'pending')
      .sort((a, b) => (b.detector?.confidence ?? 0) - (a.detector?.confidence ?? 0));
    const m = new Map<ClaimDomain, IncidentClaim[]>();
    for (const inc of queue) {
      const k = (inc.category || 'other') as ClaimDomain;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(inc);
    }
    return DOMAIN_ORDER.filter((d) => m.has(d)).map((d) => ({ domain: d, claims: m.get(d)! }));
  }, [incidents]);

  const queueCount = queueByDomain.reduce((n, g) => n + g.claims.length, 0);

  const openClaim = (id: string) => {
    setCurrentIncidentId(id);
    setPage('counter_narrative');
  };

  const findEvidence = async (id: string) => {
    setFinding((m) => ({ ...m, [id]: 'Searching fact-checker sources…' }));
    const result = await onRefreshClaimEvidence(id);
    setFinding((m) => ({
      ...m,
      [id]: result ? describeRefresh(result) : 'Could not search for evidence (backend unavailable).',
    }));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={tr('Professional Verification Desk')}
        title={tr('Human Review & Live Voting')}
        subtitle={tr(
          'Vote on live unclaimed news, contribute verified journalist evidence by headline or topic, and track admin-published reports.',
        )}
      />

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('unclaimed')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              activeTab === 'unclaimed'
                ? 'bg-[var(--accent-tint)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--page-fg)]'
            }`}
          >
            {tr('Live Unclaimed News')} ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pipeline')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              activeTab === 'pipeline'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-500 dark:text-amber-300'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--page-fg)]'
            }`}
          >
            {tr('Pipeline Review Queue')} ({queueCount})
          </button>
        </div>

        {activeTab === 'unclaimed' && currentUser && (
          <div className="flex flex-wrap items-center gap-2">
            {canEditHumanReview && (
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--accent-border)] bg-[var(--accent-tint)] text-[var(--accent-primary)] hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr('Submit Unclaimed News / Topic')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSyncLive()}
              disabled={syncingLive}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--page-fg)] hover:border-[var(--accent-border)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingLive ? 'animate-spin' : ''}`} />
              <span>{syncingLive ? tr('Syncing live feeds…') : tr('Sync Live News')}</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs sm:text-sm text-rose-600 dark:text-rose-400 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {activeTab === 'unclaimed' ? (
        <div className="space-y-5">
          {!currentUser && (
            <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-tint)] px-4 py-3 text-xs sm:text-sm text-[var(--page-fg)] flex flex-wrap items-center justify-between gap-2">
              <span>
                {tr('Viewing live unclaimed news openly without sign-in. Sign in to vote, submit new headlines, or attach journalist evidence.')}
              </span>
              <button
                type="button"
                onClick={() => setPage('auth')}
                className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer"
              >
                {tr('Sign in')}
              </button>
            </div>
          )}
            {showAddForm && (
              <form onSubmit={handleCreateNews} className="premium-card p-4 sm:p-5 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                  {tr('Add Live Unclaimed News / Topic for Peer Review')}
                </div>
                <input
                  type="text"
                  value={newHeadline}
                  onChange={(e) => setNewHeadline(e.target.value)}
                  placeholder={tr('Enter breaking headline, rumour, or topic…')}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-sm text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={newTopic}
                    onChange={(e) => setNewTopic(e.target.value)}
                    placeholder={tr('Topic (e.g. Public Health, Elections)')}
                    className="px-3 py-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <input
                    type="text"
                    value={newSource}
                    onChange={(e) => setNewSource(e.target.value)}
                    placeholder={tr('Source / Outlet name')}
                    className="px-3 py-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <input
                    type="url"
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="https://... (optional source link)"
                    className="px-3 py-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="px-3.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-muted)] cursor-pointer"
                  >
                    {tr('Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingNews}
                    className="px-4 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {creatingNews && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{tr('Add to Review Desk')}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Filters & Search */}
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', 'All'],
                  ['unclaimed', 'Unclaimed'],
                  ['marked_claim', 'Marked Claim'],
                  ['marked_authentic', 'Marked Authentic'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                    statusFilter === key
                      ? 'bg-[var(--accent-tint)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--page-fg)]'
                  }`}
                >
                  {tr(label)}
                </button>
              ))}
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={tr('Filter by headline, topic, or source…')}
                className="w-full sm:w-64 sm:ml-auto px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            {loading ? (
              <div className="premium-card p-10 text-center text-xs text-[var(--text-muted)] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                <span>{tr('Loading live unclaimed news from Neo4j…')}</span>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="premium-card p-10 text-center text-sm text-[var(--text-muted)]">
                {tr('No live unclaimed news matches these filters. Click "Sync Live News" or submit a topic above.')}
              </div>
            ) : (
              <div className="space-y-4">
                {filteredItems.map((item) => {
                  const sourceHref = safeUrl(item.url);
                  const isEvidenceOpen = openEvidenceFor === item.id;
                  const reportOpen = expandedReportId === item.id;
                  const vc = item.vote_counts;
                  return (
                    <article key={item.id} className="premium-card p-4 sm:p-6 space-y-4">
                      {/* Header Row */}
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="px-2 py-0.5 rounded bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold">
                              {item.topic || 'Live News'}
                            </span>
                            <span className="text-[var(--text-muted)] font-mono-code">
                              {item.source || 'Live Feed'} · {formatRelative(item.created_at)}
                            </span>
                            {item.status === 'marked_claim' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-600 dark:text-rose-400 font-semibold">
                                <ShieldAlert className="w-3 h-3" />
                                <span>{tr('Admin Marked: Claim')}</span>
                              </span>
                            ) : item.status === 'marked_authentic' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-400 font-semibold">
                                <ShieldCheck className="w-3 h-3" />
                                <span>{tr('Admin Marked: Authentic')}</span>
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-700 dark:text-amber-400 font-semibold">
                                {tr('Live Unclaimed')}
                              </span>
                            )}
                          </div>

                          <h3 className="text-[15.5px] font-semibold text-[var(--page-fg)] leading-snug">
                            {item.headline}
                          </h3>

                          {sourceHref && (
                            <a
                              href={sourceHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-[var(--accent-primary)] hover:underline"
                            >
                              <span>{tr('Inspect original news source')}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>

                        {/* Live Total Vote Counter visible to all professionals */}
                        <div className="px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-center shrink-0 min-w-[92px]">
                          <div className="text-lg font-bold font-mono-code text-[var(--page-fg)]">
                            {vc.total}
                          </div>
                          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                            {tr(vc.total === 1 ? 'Pro Vote' : 'Pro Votes')}
                          </div>
                        </div>
                      </div>

                      {/* Journalist Voting Bar (read-only counts for Reviewer / View-only roles) */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {canEditHumanReview ? (
                          <>
                            <button
                              type="button"
                              disabled={!currentUser || votingId === item.id}
                              title={!currentUser ? tr('Sign in to vote') : undefined}
                              onClick={() => void handleVote(item.id, 'claim')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
                                item.viewer_vote === 'claim'
                                  ? 'bg-rose-500/20 border-rose-500 text-rose-600 dark:text-rose-400'
                                  : 'bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-rose-500/50'
                              }`}
                            >
                              <ShieldAlert className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                              <span>{tr('Vote Claim')}</span>
                              <span className="font-mono-code opacity-85">({vc.claim})</span>
                            </button>

                            <button
                              type="button"
                              disabled={!currentUser || votingId === item.id}
                              title={!currentUser ? tr('Sign in to vote') : undefined}
                              onClick={() => void handleVote(item.id, 'authentic')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
                                item.viewer_vote === 'authentic'
                                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-emerald-500/50'
                              }`}
                            >
                              <ThumbsUp className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                              <span>{tr('Vote Authentic')}</span>
                              <span className="font-mono-code opacity-85">({vc.authentic})</span>
                            </button>

                            <button
                              type="button"
                              disabled={!currentUser || votingId === item.id}
                              title={!currentUser ? tr('Sign in to vote') : undefined}
                              onClick={() => void handleVote(item.id, 'needs_review')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
                                item.viewer_vote === 'needs_review'
                                  ? 'bg-amber-500/20 border-amber-500 text-amber-700 dark:text-amber-400'
                                  : 'bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-amber-500/50'
                              }`}
                            >
                              <HelpCircle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                              <span>{tr('Needs Deeper Check')}</span>
                              <span className="font-mono-code opacity-85">({vc.needs_review})</span>
                            </button>

                            <button
                              type="button"
                              disabled={!currentUser}
                              title={!currentUser ? tr('Sign in to submit evidence') : undefined}
                              onClick={() => {
                                if (isEvidenceOpen) {
                                  setOpenEvidenceFor(null);
                                } else {
                                  setOpenEvidenceFor(item.id);
                                  setEvTopic(item.topic || '');
                                }
                              }}
                              className="sm:ml-auto px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--accent-border)] bg-[var(--accent-tint)] text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <MessageSquarePlus className="w-3.5 h-3.5" />
                              <span>{isEvidenceOpen ? tr('Close Form') : tr('Submit Evidence')}</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-[var(--text-muted)] inline-flex items-center gap-1.5">
                              <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                              <span>{tr('Claim')}: {vc.claim}</span>
                            </span>
                            <span className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-[var(--text-muted)] inline-flex items-center gap-1.5">
                              <ThumbsUp className="w-3.5 h-3.5 text-emerald-500" />
                              <span>{tr('Authentic')}: {vc.authentic}</span>
                            </span>
                            <span className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-[var(--text-muted)] inline-flex items-center gap-1.5">
                              <HelpCircle className="w-3.5 h-3.5 text-amber-500" />
                              <span>{tr('Needs Check')}: {vc.needs_review}</span>
                            </span>
                            <span className="sm:ml-auto px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] font-medium text-amber-500 dark:text-amber-400">
                              {tr('View only — Reviewer cannot vote or submit evidence')}
                            </span>
                          </>
                        )}
                      </div>

                      {/* Submit Evidence Drawer */}
                      {canEditHumanReview && isEvidenceOpen && (
                        <form
                          onSubmit={(e) => void handleSubmitEvidence(e, item.id)}
                          className="rounded-xl border border-[var(--accent-border)] bg-[var(--bg-sunken)] p-4 space-y-3"
                        >
                          <div className="text-xs font-semibold text-[var(--page-fg)]">
                            {tr('Submit Journalist Evidence for Admin & Peer Review')}
                          </div>
                          <textarea
                            rows={3}
                            value={evSummary}
                            onChange={(e) => setEvSummary(e.target.value)}
                            placeholder={tr(
                              'Describe verified facts, primary sources, document checks, or field findings related to this news…',
                            )}
                            className="w-full px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <input
                              type="url"
                              value={evUrl}
                              onChange={(e) => setEvUrl(e.target.value)}
                              placeholder="https://... (verified source link)"
                              className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                            />
                            <select
                              value={evStance}
                              onChange={(e) => setEvStance(e.target.value as EvidenceStanceKind)}
                              className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                            >
                              <option value="supports_claim">{tr('Supports Misinformation Claim')}</option>
                              <option value="supports_authentic">{tr('Supports News Authenticity')}</option>
                              <option value="context">{tr('Context / Field Verification')}</option>
                            </select>
                            <input
                              type="text"
                              value={evTopic}
                              onChange={(e) => setEvTopic(e.target.value)}
                              placeholder={tr('Topic tag')}
                              className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setOpenEvidenceFor(null)}
                              className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-muted)] cursor-pointer"
                            >
                              {tr('Cancel')}
                            </button>
                            <button
                              type="submit"
                              disabled={submittingEv}
                              className="px-4 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {submittingEv && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>{tr('Publish Evidence to Review Desk')}</span>
                            </button>
                          </div>
                        </form>
                      )}

                      {/* Submitted Journalist Evidences */}
                      {item.evidences.length > 0 && (
                        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            {tr('Submitted Journalist Evidence')} ({item.evidences.length})
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {item.evidences.map((ev) => {
                              const evHref = safeUrl(ev.source_url);
                              return (
                                <div
                                  key={ev.id}
                                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sunken)] p-3 space-y-1.5 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="font-semibold text-[var(--page-fg)] inline-flex items-center gap-1">
                                      <span>{ev.author_name}</span>
                                      {ev.author_badge && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--accent-primary)] text-[10px]">
                                          <Award className="w-2.5 h-2.5" />
                                          <span>{ev.author_badge}</span>
                                        </span>
                                      )}
                                    </span>
                                    <span
                                      className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                        ev.stance === 'supports_claim'
                                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                          : ev.stance === 'supports_authentic'
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                                      }`}
                                    >
                                      {ev.stance === 'supports_claim'
                                        ? tr('Claim Evidence')
                                        : ev.stance === 'supports_authentic'
                                        ? tr('Authentic Evidence')
                                        : tr('Context')}
                                    </span>
                                  </div>
                                  <p className="text-[var(--page-fg)] leading-relaxed">{ev.summary}</p>
                                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                                    <span>{ev.author_org || formatRelative(ev.created_at)}</span>
                                    {evHref && (
                                      <a
                                        href={evHref}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
                                      >
                                        <span>{tr('Source')}</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Admin Published Report */}
                      {item.admin_report && (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-3.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4" />
                              <span>{item.admin_report.title}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setExpandedReportId(reportOpen ? null : item.id)}
                              className="text-xs font-semibold text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>{reportOpen ? tr('Hide Report') : tr('Read Official Report')}</span>
                            </button>
                          </div>
                          <p className="text-xs text-[var(--page-fg)]">{item.admin_report.summary}</p>
                          {reportOpen && (
                            <pre className="whitespace-pre-wrap font-sans text-xs text-[var(--page-fg)] bg-[var(--bg-surface)] rounded-lg p-3 border border-[var(--border-subtle)] leading-relaxed">
                              {item.admin_report.body}
                            </pre>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}

            {/* Verified Claims Accepted by Admin — Shown below for Reviewer Classification */}
            <section className="pt-6 border-t border-[var(--border-subtle)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--page-fg)]">
                    {tr('Verified Claims Accepted by Admin (For Reviewer Classification)')}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    {tr('Analyst-submitted evidence reviewed and accepted by Admin appears here for final classification.')}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/12 border border-emerald-500/35 text-emerald-600 dark:text-emerald-400">
                  {adminVerifiedItems.length}
                </span>
              </div>

              {adminVerifiedItems.length === 0 ? (
                <div className="premium-card p-6 text-center text-xs text-[var(--text-muted)]">
                  {tr('No admin-accepted claims are awaiting classification yet.')}
                </div>
              ) : (
                <div className="space-y-3">
                  {adminVerifiedItems.map((item) => (
                    <div key={`verified-${item.id}`} className="premium-card p-4 space-y-2 border-emerald-500/30">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 dark:text-emerald-400">
                          {item.status === 'marked_claim' ? tr('Accepted as Claim') : tr('Accepted as Authentic')}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {item.source} · {formatRelative(item.created_at)}
                        </span>
                      </div>
                      <h4 className="text-sm font-semibold text-[var(--page-fg)]">{item.headline}</h4>
                      {item.admin_report && (
                        <p className="text-xs text-[var(--text-muted)] leading-relaxed">{item.admin_report.summary}</p>
                      )}
                      {item.evidences.length > 0 && (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {tr('Analyst evidence count')}: <strong className="text-[var(--page-fg)]">{item.evidences.length}</strong>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
      ) : queueCount === 0 ? (
        <div className="premium-card p-10 text-center text-[var(--text-muted)]">
          {tr('No pipeline claims currently require human review.')}
        </div>
      ) : (
        <div className="space-y-7">
          {queueByDomain.map(({ domain: d, claims }) => (
            <div key={d}>
              <div className="flex items-center gap-2 mb-3">
                <h3 className="text-xs font-bold uppercase tracking-widest text-amber-600 dark:text-amber-300">
                  {td(d)}
                </h3>
                <span className="text-[10px] font-mono-code text-[var(--text-muted)]">{claims.length}</span>
                <div className="flex-1 h-px bg-[var(--border-subtle)]" />
              </div>

              <div className="space-y-4">
                {claims.map((inc) => {
                  const sev = severityOf(inc);
                  const tone = severityTone(sev);
                  const srcCount = inc.ragDrafter?.sources?.length ?? 0;
                  return (
                    <div key={inc.id} className={`premium-card p-4 sm:p-5 ${tone.leftStripe}`}>
                      {inc.currentStage === 'hitl_gate' && (
                        <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-widest uppercase mb-2 border ${
                          sev === 'critical'
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-300'
                            : 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                        }`}>
                          {sev === 'critical' ? (
                            <ShieldAlert className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{tr(sev === 'critical' ? 'Critical — Auto-escalated' : 'Auto-escalated - high severity')}</span>
                        </div>
                      )}
                      <p className="text-[15px] font-semibold text-[var(--page-fg)] leading-snug">
                        “{tr(inc.claimText)}”
                      </p>
                      <div className={`flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-[11px] font-semibold uppercase tracking-wider ${tone.text}`}>
                        <span className="inline-flex items-center gap-1">
                          {sev === 'critical' ? (
                            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : sev === 'high' ? (
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : sev === 'medium' ? (
                            <Info className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {tr('Severity')} {tr(sev)}
                        </span>
                        <span>{tr('Confidence')} {inc.detector?.confidence ?? '—'}%</span>
                        <span>{tr('Origin')} {inc.origin?.patientZero.username ?? '—'}</span>
                        <span>{tr('Spread')} {formatReach(inc.spread?.projected6hReachUncontained)}</span>
                        <span>{tr('Evidence')} {srcCount}</span>
                      </div>

                      {inc.detector?.reasoning && (
                        <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-3 leading-relaxed">
                          <span className="font-semibold text-[var(--page-fg)]">{tr('Why flagged')}: </span>
                          {tr(inc.detector.reasoning)}
                        </p>
                      )}

                      {inc.detector?.manipulationTechniques?.length ? (
                        <div className="flex flex-wrap gap-1.5 mt-2.5">
                          {inc.detector.manipulationTechniques.map((tech, i) => (
                            <span
                              key={i}
                              className="text-[10px] uppercase font-mono-code px-2 py-0.5 rounded bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/35 font-medium"
                            >
                              {tr(tech)}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-3 leading-relaxed">
                        <span className="font-semibold text-[var(--page-fg)]">{tr('Counter-narrative')}: </span>
                        {srcCount
                          ? tr(inc.ragDrafter?.counterNarrative.fullRebuttal || '')
                          : tr(`not generated — no ${DOMAIN_LABELS[d].toLowerCase()} evidence in the store matched this claim.`)}
                      </p>

                      <div className="flex flex-wrap gap-2 mt-4">
                        {canEditHumanReview && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleReviewDecision(inc.id, true)}
                              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] cursor-pointer"
                            >
                              {tr('Approve')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReviewDecision(inc.id, false)}
                              className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-500/12 border border-rose-500/40 text-rose-700 dark:text-rose-300 cursor-pointer"
                            >
                              {tr('Reject')}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => openClaim(inc.id)}
                          className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--page-fg)] cursor-pointer"
                        >
                          {tr('Open full analysis')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void findEvidence(inc.id)}
                          disabled={finding[inc.id]?.startsWith('Searching')}
                          className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--accent-primary)] disabled:opacity-60 cursor-pointer"
                        >
                          {finding[inc.id]?.startsWith('Searching')
                            ? tr('Searching…')
                            : srcCount
                              ? tr('Refresh live evidence')
                              : tr('Find live evidence')}
                        </button>
                      </div>
                      {finding[inc.id] && (
                        <p className="text-xs text-[var(--text-muted)] mt-2" aria-live="polite">
                          {finding[inc.id]}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
