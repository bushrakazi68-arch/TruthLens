import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSearch,
  HelpCircle,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { IncidentClaim, MainAppPage } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { seedSeenAlertKeys, triggerAlertCue } from '../lib/alertCue';
import {
  type LiveChatMessage,
  type LiveFinding,
  type LiveInvestigationSession,
  type LiveNotification,
  type LiveSourceCategory,
  type StreamConnectionState,
  refreshLiveInvestigation,
  sendLiveInvestigationChat,
  setActiveVoiceInvestigationContext,
  startLiveInvestigation,
  subscribeLiveInvestigationStream,
  toggleLiveInvestigationMonitoring,
} from '../services/liveInvestigation';

interface LiveInvestigationPanelProps {
  incident: IncidentClaim;
  onClose?: () => void;
  setPage?: (p: MainAppPage) => void;
}

type PanelTab = 'feed' | 'evidence' | 'chat' | 'timeline';

const CATEGORY_LABELS: Record<'all' | LiveSourceCategory, string> = {
  all: 'All',
  news: 'News',
  government: 'Gov',
  police: 'Police',
  social: 'Social',
  video: 'Video',
  fact_check: 'Fact-Check',
  other: 'Archive',
};

const SUGGESTED_CHAT_QUESTIONS = [
  'What is confirmed right now?',
  'Has any government or official source responded?',
  'Are there contradicting reports?',
  'What is still unknown?',
];

function fmtTime(raw?: string): string {
  if (!raw) return '—';
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return raw;
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function fmtDateTime(raw?: string): string {
  if (!raw) return 'Recent';
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return raw;
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderInlineParts(line: string): React.ReactNode[] {
  const cleaned = line.replace(/\$([A-Za-z0-9_]+)\$/g, (_, sym) => sym.replace(/_/g, ''));
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  const out: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIdx) {
      out.push(cleaned.slice(lastIdx, match.index));
    }
    const tok = match[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      out.push(
        <strong key={key++} className="font-bold text-[var(--page-fg)]">
          {tok.slice(2, -2)}
        </strong>,
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      out.push(
        <em key={key++} className="italic">
          {tok.slice(1, -1)}
        </em>,
      );
    } else {
      const lm = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(tok);
      if (lm) {
        out.push(
          <a
            key={key++}
            href={lm[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent-primary)] hover:underline font-medium"
          >
            {lm[1]}
          </a>,
        );
      } else {
        out.push(tok);
      }
    }
    lastIdx = match.index + tok.length;
  }

  if (lastIdx < cleaned.length) {
    out.push(cleaned.slice(lastIdx));
  }
  return out;
}

function renderChatBody(content: string): React.ReactNode {
  const lines = String(content || '').split(/\r?\n/);
  return (
    <div className="space-y-1.5">
      {lines.map((raw, idx) => {
        const trimmed = raw.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        const bulletMatch = /^[-*•]\s+(.*)$/.exec(trimmed);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-[var(--accent-primary)] font-bold leading-5">•</span>
              <span className="flex-1">{renderInlineParts(bulletMatch[1])}</span>
            </div>
          );
        }
        return <div key={idx}>{renderInlineParts(trimmed)}</div>;
      })}
    </div>
  );
}

function badgeFor(vclass: LiveFinding['verification_classification']): { label: string; cls: string } {
  switch (vclass) {
    case 'officially_confirmed':
      return { label: 'Official', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/35' };
    case 'contradicting':
      return { label: 'Contradicts', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/35' };
    case 'unverified_social':
      return { label: 'Unverified Social', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/35' };
    case 'syndicated_duplicate':
      return { label: 'Syndicated', cls: 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-subtle)]' };
    case 'historical_context':
      return { label: 'Fact Archive', cls: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/35' };
    default:
      return { label: 'Supporting', cls: 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border-[var(--accent-primary)]/35' };
  }
}

export const LiveInvestigationPanel: React.FC<LiveInvestigationPanelProps> = ({
  incident,
  onClose,
  setPage,
}) => {
  const { lang, tr } = useLanguage();
  const [session, setSession] = useState<LiveInvestigationSession | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [connState, setConnState] = useState<StreamConnectionState>('connecting');
  const [activeTab, setActiveTab] = useState<PanelTab>('feed');
  const [categoryFilter, setCategoryFilter] = useState<'all' | LiveSourceCategory>('all');
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [latestAlert, setLatestAlert] = useState<LiveNotification | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const headline = incident.claimText;
  const originalText = incident.ingestion?.originalText || incident.claimText;
  const publisher = incident.origin?.patientZero?.platform || incident.ingestion?.platform || 'Live Feed';
  const sourceUrl = incident.ingestion?.mediaUrl || '';
  const publishedAt =
    incident.origin?.patientZero?.firstSeenTimestamp ||
    incident.pipelineStartedAt ||
    incident.ingestion?.timestamp ||
    '';

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let pollTimer: number | null = null;

    setLoading(true);
    setError(null);
    setLatestAlert(null);
    setCategoryFilter('all');

    startLiveInvestigation({
      claim_id: incident.id,
      headline,
      original_text: originalText,
      publisher,
      source_url: sourceUrl,
      published_at: publishedAt,
    })
      .then((initial) => {
        if (cancelled) return;
        seedSeenAlertKeys((initial.notifications || []).map((n) => `live:${n.notif_key}`));
        setSession(initial);
        setLoading(false);
        setActiveVoiceInvestigationContext({
          claimId: incident.id,
          liveSessionId: initial.session_id,
          headline,
        });

        unsubscribe = subscribeLiveInvestigationStream(initial.session_id, {
          onConnectionChange: (st) => !cancelled && setConnState(st),
          onSnapshot: (snap) => !cancelled && setSession(snap),
          onClaimsExtracted: (plan) =>
            !cancelled &&
            setSession((prev) =>
              prev
                ? {
                    ...prev,
                    extracted_claims: plan.claims,
                    entities: plan.entities,
                    locations: plan.locations,
                    keywords: plan.keywords,
                  }
                : prev,
            ),
          onFindingsDiscovered: (payload) =>
            !cancelled &&
            setSession((prev) => {
              if (!prev) return prev;
              const map = new Map<string, LiveFinding>();
              [...payload.findings, ...prev.findings].forEach((f) => {
                if (!map.has(f.canonical_hash)) map.set(f.canonical_hash, f);
              });
              const merged = Array.from(map.values()).sort(
                (a, b) => (b.relevance_score || 0) - (a.relevance_score || 0) || (b.discovered_at || '').localeCompare(a.discovered_at || ''),
              );
              return {
                ...prev,
                findings: merged,
                evidence_buckets: payload.evidence_buckets || prev.evidence_buckets,
                last_updated_at: payload.last_updated_at || prev.last_updated_at,
              };
            }),
          onTimelineEvent: (ev) =>
            !cancelled &&
            setSession((prev) => {
              if (!prev || prev.timeline.some((t) => t.event_id === ev.event_id)) return prev;
              return { ...prev, timeline: [...prev.timeline, ev] };
            }),
          onEvidenceUpdated: (payload) =>
            !cancelled &&
            setSession((prev) =>
              prev
                ? {
                    ...prev,
                    status: payload.status || prev.status,
                    last_updated_at: payload.last_updated_at || prev.last_updated_at,
                    evidence_buckets: payload.evidence_buckets || prev.evidence_buckets,
                    sources_status: payload.sources_status || prev.sources_status,
                  }
                : prev,
            ),
          onFormalVerificationUpdated: (formal) =>
            !cancelled && setSession((prev) => (prev ? { ...prev, formal_status: formal } : prev)),
          onNotification: (notif) => {
            if (cancelled) return;
            setLatestAlert(notif);
            setSession((prev) =>
              !prev || prev.notifications.some((n) => n.notif_key === notif.notif_key)
                ? prev
                : { ...prev, notifications: [notif, ...prev.notifications] },
            );
            const cueLevel =
              notif.severity === 'warning'
                ? 'high'
                : notif.severity === 'official'
                ? 'official'
                : notif.severity === 'success'
                ? 'official'
                : 'medium';
            triggerAlertCue({
              dedupKey: `live:${notif.notif_key}`,
              level: cueLevel,
              cueKind:
                notif.severity === 'warning'
                  ? 'breaking'
                  : notif.severity === 'official'
                  ? 'official'
                  : undefined,
              lang: lang || 'en',
            });
          },
          onStatusChanged: (st) =>
            !cancelled &&
            setSession((prev) =>
              prev
                ? { ...prev, status: st.status, last_updated_at: st.last_updated_at || prev.last_updated_at }
                : prev,
            ),
          onError: (msg) => !cancelled && setError(msg),
        });

        // Fallback silent sync every 15s ensures continuous automatic refresh even across proxies
        pollTimer = window.setInterval(async () => {
          if (cancelled) return;
          try {
            const res = await fetch(`/api/live-investigation/sessions/${encodeURIComponent(initial.session_id)}`);
            if (!res.ok) return;
            const body = await res.json();
            if (!cancelled && body?.session) {
              setSession(body.session);
            }
          } catch {
            // SSE remains primary
          }
        }, 15000);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoading(false);
          setError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
  }, [incident.id]);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [session?.chat_history?.length, activeTab]);

  const sortedFindings = useMemo(() => {
    const list = session?.findings || [];
    const sorted = [...list].sort(
      (a, b) => (b.relevance_score || 0) - (a.relevance_score || 0) || (b.discovered_at || '').localeCompare(a.discovered_at || ''),
    );
    if (categoryFilter === 'all') return sorted;
    return sorted.filter((f) => f.source_category === categoryFilter);
  }, [session?.findings, categoryFilter]);

  const activeCategoryTabs = useMemo(() => {
    const counts: Record<string, number> = { all: session?.findings?.length || 0 };
    (session?.findings || []).forEach((f) => {
      counts[f.source_category] = (counts[f.source_category] || 0) + 1;
    });
    return (Object.keys(CATEGORY_LABELS) as Array<'all' | LiveSourceCategory>)
      .filter((k) => k === 'all' || (counts[k] || 0) > 0)
      .map((k) => ({ id: k, label: CATEGORY_LABELS[k], count: counts[k] || 0 }));
  }, [session?.findings]);

  const handleManualRefresh = async () => {
    if (!session || refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      await refreshLiveInvestigation(session.session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      window.setTimeout(() => setRefreshing(false), 600);
    }
  };

  const handleToggleMonitoring = async () => {
    if (!session) return;
    try {
      const updated = await toggleLiveInvestigationMonitoring(session.session_id, !session.monitoring_enabled);
      setSession(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendChat = async (questionOverride?: string) => {
    if (!session || chatSending) return;
    const q = (questionOverride ?? chatInput).trim();
    if (!q) return;
    setChatSending(true);
    if (!questionOverride) setChatInput('');
    const optimisticUser: LiveChatMessage = {
      msg_id: `tmp-${Date.now()}`,
      session_id: session.session_id,
      role: 'user',
      content: q,
      created_at: new Date().toISOString(),
    };
    setSession((prev) => (prev ? { ...prev, chat_history: [...prev.chat_history, optimisticUser] } : prev));
    try {
      const reply = await sendLiveInvestigationChat(session.session_id, q, lang || 'en');
      setSession((prev) => (prev ? { ...prev, chat_history: [...prev.chat_history, reply] } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChatSending(false);
    }
  };

  const formal = session?.formal_status;
  const buckets = session?.evidence_buckets;
  const isSearching = session?.status === 'searching' || session?.status === 'initializing' || loading;

  return (
    <aside
      aria-label="Live Investigation Intelligence Engine"
      className="premium-card flex flex-col overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] max-h-[820px] xl:max-h-none xl:h-full"
    >
      {/* Single-Row Compact Header */}
      <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sunken)]/60 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2 w-2 shrink-0">
            {(isSearching || session?.monitoring_enabled) && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--accent-primary)] opacity-75" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                connState === 'connected' ? 'bg-[var(--accent-primary)]' : 'bg-amber-400'
              }`}
            />
          </span>
          <span className="text-xs font-bold text-[var(--page-fg)] truncate">
            {tr('Live Investigation')}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] border border-[var(--accent-primary)]/30 shrink-0">
            {isSearching ? 'Syncing…' : session?.monitoring_enabled ? 'Live · Auto 15s' : 'Paused'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {session && (
            <>
              <button
                type="button"
                onClick={handleToggleMonitoring}
                title={session.monitoring_enabled ? 'Pause auto-refresh' : 'Resume auto-refresh'}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-surface)] cursor-pointer transition-colors"
              >
                {session.monitoring_enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={refreshing}
                title="Refresh relevant sources now"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing || isSearching ? 'animate-spin text-[var(--accent-primary)]' : ''}`} />
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close panel"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--bg-surface)] cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Compact Real-Time Alert Strip */}
      {latestAlert && (
        <div
          role="alert"
          className={`px-4 py-2 border-b flex items-center justify-between gap-2 text-[11px] shrink-0 border-l-4 ${
            latestAlert.severity === 'warning'
              ? 'bg-rose-500/12 border-rose-500/35 border-l-rose-500'
              : latestAlert.severity === 'official'
              ? 'bg-emerald-500/12 border-emerald-500/35 border-l-emerald-500'
              : latestAlert.severity === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 border-l-emerald-500'
              : 'bg-cyan-500/10 border-cyan-500/30 border-l-cyan-500'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 truncate text-[var(--page-fg)] font-medium">
            {latestAlert.severity === 'warning' ? (
              <ShieldAlert className="w-3.5 h-3.5 text-rose-500 animate-pulse shrink-0" />
            ) : latestAlert.severity === 'official' ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : latestAlert.severity === 'success' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : (
              <Bell className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
            )}
            <span className="truncate">{latestAlert.title}: {latestAlert.body}</span>
          </div>
          <button type="button" onClick={() => setLatestAlert(null)} className="text-[var(--text-muted)] cursor-pointer shrink-0">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Compact Selected Story Summary */}
      <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-1.5 shrink-0">
        <div className="text-[12.5px] font-semibold text-[var(--page-fg)] leading-snug line-clamp-2">
          “{headline}”
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-[var(--accent-primary)]" />
              Synced {session ? fmtTime(session.last_updated_at) : '—'}
            </span>
            {sourceUrl && (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-[var(--accent-primary)] hover:underline"
              >
                <span>Source</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            )}
          </div>

          {formal?.completed ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
              <ShieldCheck className="w-3 h-3" />
              Formal Verdict Ready
              {setPage && (
                <button
                  type="button"
                  onClick={() => setPage('counter_narrative')}
                  className="ml-1 underline cursor-pointer"
                >
                  Open
                </button>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
              <AlertTriangle className="w-3 h-3" />
              Preliminary · Formal pipeline pending
            </span>
          )}
        </div>
      </div>

      {/* Simple 4-Tab Bar */}
      <div className="px-4 pt-2.5 pb-1 shrink-0">
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11.5px]">
          {(
            [
              ['feed', `Sources (${session?.findings.length ?? 0})`, FileSearch],
              ['evidence', 'Analysis', ShieldAlert],
              ['chat', 'AI Chat', MessageSquare],
              ['timeline', `Timeline (${session?.timeline.length ?? 0})`, Activity],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`py-1.5 px-2 rounded-lg font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors truncate ${
                activeTab === id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/30'
                  : 'text-[var(--text-muted)] hover:text-[var(--page-fg)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Tab Content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Tab 1: Relevant Sources Feed */}
        {activeTab === 'feed' && (
          <div className="space-y-2.5">
            {activeCategoryTabs.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeCategoryTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
                      categoryFilter === tab.id
                        ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border-[var(--accent-primary)]/40'
                        : 'bg-[var(--bg-sunken)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:text-[var(--page-fg)]'
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                ))}
              </div>
            )}

            {isSearching && sortedFindings.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-subtle)] p-6 text-center space-y-2">
                <RefreshCw className="w-5 h-5 text-[var(--accent-primary)] animate-spin mx-auto" />
                <div className="text-xs font-medium text-[var(--page-fg)]">
                  Searching live sources matching this headline…
                </div>
              </div>
            ) : sortedFindings.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sunken)]/40 p-5 text-center space-y-1.5">
                <div className="text-xs font-medium text-[var(--page-fg)]">
                  No direct matching external reports found yet for this exact headline.
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Monitoring continues every 15s and will display relevant reports as soon as published.
                </div>
              </div>
            ) : (
              sortedFindings.map((item) => {
                const badge = badgeFor(item.verification_classification);
                return (
                  <article
                    key={item.finding_id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sunken)]/45 p-3 space-y-1.5 hover:border-[var(--accent-primary)]/40 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--text-muted)] truncate">
                        {item.publisher}
                      </span>
                    </div>

                    <h4 className="text-[12.5px] font-semibold text-[var(--page-fg)] leading-snug">
                      {item.headline}
                    </h4>

                    {item.summary && (
                      <p className="text-[11.5px] text-[var(--text-muted)] leading-snug line-clamp-2">
                        {item.summary}
                      </p>
                    )}

                    <div className="pt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                      <span>{fmtDateTime(item.published_at || item.discovered_at)}</span>
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline font-medium shrink-0"
                        >
                          <span>Open Source</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Evidence Analysis Buckets */}
        {activeTab === 'evidence' && buckets && (
          <div className="space-y-2.5">
            {(
              [
                ['Officially Confirmed', buckets.officially_confirmed, 'text-emerald-700 dark:text-emerald-400', CheckCircle2],
                ['Supporting', buckets.supporting, 'text-[var(--accent-primary)]', FileSearch],
                ['Contradicting / Debunks', buckets.contradicting, 'text-rose-600 dark:text-rose-400', ShieldAlert],
                ['Unverified Social & Video', buckets.unverified_social, 'text-amber-700 dark:text-amber-400', AlertTriangle],
              ] as const
            ).map(([title, items, colorCls, Icon]) => (
              <div
                key={title}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sunken)]/45 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--page-fg)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Icon className={`w-3.5 h-3.5 ${colorCls}`} />
                    {title}
                  </span>
                  <span className="font-mono-code text-[11px] text-[var(--text-muted)]">{items.length}</span>
                </div>
                {items.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)]">None matching this headline yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {items.slice(0, 5).map((f) => (
                      <li key={f.finding_id} className="text-[11.5px] text-[var(--page-fg)] flex items-start justify-between gap-2">
                        <span className="line-clamp-2">
                          <strong>{f.publisher}:</strong> {f.headline}
                        </span>
                        {f.url && (
                          <a href={f.url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-primary)] shrink-0 mt-0.5">
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <HelpCircle className="w-3.5 h-3.5" />
                Missing Information
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[var(--text-muted)]">
                {(buckets.missing_information || []).slice(0, 4).map((gap, i) => (
                  <li key={i}>{gap}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Tab 3: AI Investigation Chat */}
        {activeTab === 'chat' && (
          <div className="flex flex-col space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTED_CHAT_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={chatSending || !session}
                  onClick={() => void handleSendChat(q)}
                  className="px-2.5 py-1 rounded-full text-[11px] bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 text-[var(--page-fg)] cursor-pointer disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sunken)]/45 p-3 space-y-2.5 min-h-[220px] max-h-[360px] overflow-y-auto">
              {(!session?.chat_history || session.chat_history.length === 0) ? (
                <div className="text-xs text-[var(--text-muted)] text-center py-8 space-y-1.5">
                  <Sparkles className="w-4 h-4 text-[var(--accent-primary)] mx-auto" />
                  <p>Ask questions grounded strictly in retrieved sources for this story.</p>
                </div>
              ) : (
                session.chat_history.map((m) => (
                  <div
                    key={m.msg_id}
                    className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'ml-8 bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[var(--page-fg)]'
                        : 'mr-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--page-fg)]'
                    }`}
                  >
                    {renderChatBody(m.content)}
                    {m.citations && m.citations.length > 0 && (
                      <div className="mt-1.5 pt-1.5 border-t border-[var(--border-subtle)] flex flex-wrap gap-2">
                        {m.citations.slice(0, 4).map((c, idx) => (
                          <a
                            key={idx}
                            href={c.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[10.5px] text-[var(--accent-primary)] hover:underline"
                          >
                            <span>[{idx + 1}] {c.label.slice(0, 30)}</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendChat();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                disabled={chatSending || !session}
                placeholder="Ask about this breaking news…"
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <button
                type="submit"
                disabled={chatSending || !chatInput.trim() || !session}
                className="px-3 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}

        {/* Tab 4: Investigation Timeline */}
        {activeTab === 'timeline' && (
          <div className="relative pl-5 space-y-3.5 before:content-[''] before:absolute before:left-[6px] before:top-2 before:bottom-2 before:w-px before:bg-[var(--border-subtle)]">
            {(session?.timeline || []).map((ev, idx) => (
              <div key={ev.event_id} className="relative">
                <span
                  className={`w-2.5 h-2.5 rounded-full absolute -left-5 top-1 border-2 ${
                    idx === (session?.timeline.length || 1) - 1
                      ? 'bg-[var(--accent-primary)] border-[var(--page-bg)]'
                      : 'bg-[var(--bg-surface)] border-[var(--accent-primary)]'
                  }`}
                />
                <div className="text-[10.5px] font-mono-code text-[var(--text-muted)]">
                  {fmtDateTime(ev.timestamp)}
                </div>
                <div className="text-xs font-semibold text-[var(--page-fg)]">{ev.title}</div>
                {ev.detail && <div className="text-[11px] text-[var(--text-muted)]">{ev.detail}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
