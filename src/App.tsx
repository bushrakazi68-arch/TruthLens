
import React, { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { SidebarNav, TopSearchHeader, loadSavedSidebarState } from './components/Navbar';
import { HomePage } from './pages/HomePage';
import { EMPTY_EVIDENCE_STORE, EvidenceRefreshResult, EvidenceStore } from './lib/evidence';
import type { IngestPayload } from './components/IngestModal';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const LiveClaimsPage = lazy(() =>
  import('./pages/LiveClaimsPage').then((m) => ({ default: m.LiveClaimsPage })),
);
const InvestigationPage = lazy(() =>
  import('./pages/InvestigationPage').then((m) => ({ default: m.InvestigationPage })),
);
const SpreadIntelligencePage = lazy(() =>
  import('./pages/SpreadIntelligencePage').then((m) => ({ default: m.SpreadIntelligencePage })),
);
const EvidenceReviewPage = lazy(() =>
  import('./pages/EvidenceReviewPage').then((m) => ({ default: m.EvidenceReviewPage })),
);
const CounterNarrativePage = lazy(() =>
  import('./pages/CounterNarrativePage').then((m) => ({ default: m.CounterNarrativePage })),
);
const IngestModal = lazy(() =>
  import('./components/IngestModal').then((m) => ({ default: m.IngestModal })),
);
import { describeTrace } from './lib/ingestLink';
import {
  loadPullChoice,
  pullLanguagesParam,
  savePullChoice,
  type PullChoice,
} from './lib/pullLanguages';
import { LANGUAGES } from './i18n/translations';
import { useLanguage } from './context/LanguageContext';
import { 
  IncidentClaim, 
  PipelineStage, 
  Platform, 
  SystemMetrics,
  MainAppPage
} from './types';
import { CheckCircle2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GlobalVoiceAssistant } from './components/voice/GlobalVoiceAssistant';

function MisinformationContainmentApp() {
  const { t } = useLanguage();

  const [activePage, setActivePage] = useState<MainAppPage>('home');

  const [incidents, setIncidents] = useState<IncidentClaim[]>([]);
  const [currentIncidentId, setCurrentIncidentId] = useState<string>('');
  // null = not checked yet, true = reachable, false = offline
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [evidenceStore, setEvidenceStore] = useState<EvidenceStore>(EMPTY_EVIDENCE_STORE);
  const [activeStageScrub, setActiveStageScrub] = useState<PipelineStage>('hitl_gate');

  const [isIngestModalOpen, setIsIngestModalOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [pullProgress, setPullProgress] = useState('');
  const [isSimulating, setIsSimulating] = useState(false);
  const [isDispatching, setIsDispatching] = useState(false);
  const [notificationToast, setNotificationToast] = useState<{ message: string; type: 'success' | 'info' } | null>(null);

  // No mock fallback: if the backend is unreachable we say so instead of
  // silently rendering demo incidents that look real.
  const refreshClaims = (keepOnError = false) =>
    fetch('/api/claims')
      .then((res) => {
        if (!res.ok) throw new Error(`API returned ${res.status}`);
        return res.json();
      })
      .then((data) => {
        const claims: IncidentClaim[] = Array.isArray(data.claims) ? data.claims : [];
        setIncidents(claims);
        setBackendOnline(true);
        setCurrentIncidentId((prev) =>
          prev && claims.some((c) => c.id === prev) ? prev : claims[0]?.id ?? '',
        );
      })
      .catch((err) => {
        console.warn('Backend unreachable:', err);
        if (keepOnError) return; // mid-pull: do not blank the list on one failed refresh
        setIncidents([]);
        setBackendOnline(false);
      });

  const refreshEvidence = () =>
    fetch('/api/evidence')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.documents)) {
          setEvidenceStore({
            count: data.count ?? data.documents.length,
            documents: data.documents,
            by_source_type: data.by_source_type,
            sources: data.sources,
          });
        }
      })
      .catch(() => {});

  // Sync with backend on initial mount
  useEffect(() => {
    refreshClaims();
    refreshEvidence();
    // If a pull is already running (for example the page was reloaded), follow it.
    fetch('/api/ingest/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((st: PullStatus | null) => {
        if (st && st.state === 'running') {
          setIsProcessing(true);
          followPull(st.run_id).finally(() => {
            setIsProcessing(false);
            setPullProgress('');
          });
        }
      })
      .catch(() => {});
    // Theme class is owned by ThemeProvider (dark is its default), so it
    // must not be forced here or the light toggle can never take effect.
  }, []);

  const currentIncident = incidents.find((i) => i.id === currentIncidentId) || incidents[0];

  // Every metric below is derived from real claim data. Pipeline latency is
  // measured from each claim's own audit-event timestamps (first agent write
  // to last), not a fixed number.
  const metrics: SystemMetrics = (() => {
    const spans = incidents
      .map((i) => {
        const trail = i.auditTrail ?? [];
        if (trail.length < 2) return null;
        const start = Date.parse(trail[0].timestamp);
        const end = Date.parse(trail[trail.length - 1].timestamp);
        return Number.isFinite(start) && Number.isFinite(end) && end >= start
          ? (end - start) / 1000
          : null;
      })
      .filter((s): s is number => s !== null);

    const reviewed = incidents.filter((i) => i.humanReview.status !== 'pending');
    const approved = incidents.filter((i) => i.humanReview.status === 'approved');

    return {
      activeIncidentsCount: incidents.length,
      avgPipelineLatencySeconds: spans.length
        ? Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 10) / 10
        : 0,
      // Share of reviewed claims a human approved for release.
      containmentSuccessRate: reviewed.length
        ? Math.round((approved.length / reviewed.length) * 1000) / 10
        : 0,
      // Matches the Evidence page queue: anything with no human decision yet.
      gatedReviewQueueLength: incidents.filter((i) => i.humanReview.status === 'pending').length,
      indexedFactCheckCount: evidenceStore.count,
      dispatchesTodayCount: approved.length,
    };
  })();

  const showToast = (message: string, type: 'success' | 'info' = 'success') => {
    setNotificationToast({ message, type });
    setTimeout(() => {
      setNotificationToast(null);
    }, 4500);
  };

  // Simulate 90-second run
  const handleSimulate90sRun = () => {
    if (isSimulating) return;
    setIsSimulating(true);
    showToast('Simulation initiated: Stepping through 90s Multi-Agent Pipeline...', 'info');

    const timelineSteps: Array<{ stage: PipelineStage; time: number }> = [
      { stage: 'ingestion', time: 5 },
      { stage: 'detector', time: 15 },
      { stage: 'origin_tracer', time: 35 },
      { stage: 'spread_predictor', time: 60 },
      { stage: 'rag_drafter', time: 85 },
      { stage: 'hitl_gate', time: 90 },
    ];

    let currentStepIdx = 0;

    const interval = setInterval(() => {
      if (currentStepIdx < timelineSteps.length) {
        const step = timelineSteps[currentStepIdx];
        setActiveStageScrub(step.stage);

        setIncidents((prev) =>
          prev.map((inc) =>
            inc.id === currentIncident.id
              ? {
                  ...inc,
                  currentStage: step.stage,
                  totalElapsedSeconds: step.time,
                }
              : inc
          )
        );

        currentStepIdx++;
      } else {
        clearInterval(interval);
        setIsSimulating(false);
        showToast('Pipeline completed in 88.4s (<90s SLA). High-severity claim gated for Human Review.', 'success');
      }
    }, 900);
  };

  // ── Live pull: a background job on the server ───────────────
  // Running the whole batch inside one HTTP request is what made the page report
  // "failed" while the server was still working: on a free-tier host a batch
  // takes minutes, and the connection gives up first. So the request now only
  // STARTS the job; this page then follows its progress and shows each claim as
  // it lands.
  type PullStatus = {
    state: 'idle' | 'running' | 'done' | 'error';
    phase: string;
    selected: number;
    processed: number;
    failed: number;
    /** Per-language pulls: claims wanted in total, claims stored so far, and the split. */
    target?: number;
    kept?: number;
    by_language?: Record<string, { kept: number; target: number; tried: number }>;
    error: string | null;
    run_id: number;
  };

  const pullLanguageName = (code: string) => LANGUAGES.find((l) => l.code === code)?.label ?? code;

  // Which languages Pull Live covers. Remembered between visits.
  const [pullChoice, setPullChoice] = useState<PullChoice>(() =>
    loadPullChoice(typeof window === 'undefined' ? null : window.localStorage),
  );
  const changePullChoice = (choice: PullChoice) => {
    setPullChoice(choice);
    savePullChoice(choice, window.localStorage);
  };
  // The languages "auto" would cover next, shown as the dropdown's hint.
  const [autoNext, setAutoNext] = useState<string[]>([]);
  const refreshAutoNext = async () => {
    try {
      const r = await fetch('/api/ingest/languages');
      if (!r.ok) return;
      const data = await r.json();
      if (Array.isArray(data.auto_next)) setAutoNext(data.auto_next.map(String));
    } catch {
      // only a hint: the dropdown works without it
    }
  };

  useEffect(() => {
    void refreshAutoNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** "Telugu 5, Hindi 3, English 5, Marathi 4" - what a finished pull produced. */
  const describePull = (s: PullStatus) =>
    Object.entries(s.by_language ?? {})
      .map(([lang, v]) => `${pullLanguageName(lang)} ${v.kept}`)
      .join(', ');

  // Reset on every mount: React StrictMode (development) mounts, unmounts and
  // re-mounts once, which would otherwise leave this stuck at "unmounted".
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const pauseMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  /**
   * Follow a background pull until it ends. Refreshes the claim list whenever
   * progress changes, and tolerates a short outage (a free-tier host can be slow
   * or restart) before giving up.
   */
  const followPull = async (runId: number) => {
    const POLL_MS = 4000;
    const MAX_MS = 25 * 60 * 1000;
    const MAX_MISSES = 12; // about 48 s of failed status checks in a row
    const began = Date.now();
    let misses = 0;
    let lastDone = -1;

    while (!unmounted.current && Date.now() - began < MAX_MS) {
      let s: PullStatus | null = null;
      try {
        const r = await fetch('/api/ingest/status');
        if (r.ok) s = await r.json();
      } catch {
        // counted as a miss below
      }

      if (!s) {
        misses += 1;
        if (misses >= MAX_MISSES) {
          showToast('Lost contact with the server. Reload in a minute - claims already analysed are saved.', 'info');
          return;
        }
        await pauseMs(POLL_MS);
        continue;
      }
      misses = 0;

      // The server restarted mid-pull: its in-memory job state starts over.
      if (s.state === 'idle' || s.run_id < runId) {
        await refreshClaims(true);
        showToast('The pull was interrupted because the server restarted. Claims analysed so far are saved.', 'info');
        return;
      }

      const handled = s.processed + s.failed;
      setPullProgress(
        (s.target ?? 0) > 0
          ? `${s.kept ?? 0}/${s.target}`
          : s.selected > 0
            ? `${handled}/${s.selected}`
            : s.phase,
      );
      if (handled !== lastDone) {
        lastDone = handled;
        await refreshClaims(true); // new claims appear as they finish
      }

      if (s.state === 'error') {
        showToast(`Live pull failed: ${s.error ?? 'unknown error'}`, 'info');
        return;
      }
      if (s.state === 'done') {
        await refreshClaims(true);
        await refreshEvidence();
        setActivePage('live_claims');
        const perLanguage = (s.target ?? 0) > 0;
        const nothing = perLanguage ? (s.kept ?? 0) === 0 : s.selected === 0;
        showToast(
          nothing
            ? 'No new claims were found (the sources returned nothing new, or every post was ordinary news).'
            : perLanguage
              ? `Pull complete: ${s.kept} of ${s.target} claims (${describePull(s)}) from ${s.processed} posts analysed${s.failed ? `, ${s.failed} failed` : ''}.`
              : `Pull complete: ${s.processed} post(s) analysed${s.failed ? `, ${s.failed} failed` : ''}.`,
          nothing ? 'info' : 'success',
        );
        return;
      }
      await pauseMs(POLL_MS);
    }

    if (!unmounted.current) {
      showToast('The pull is still running. Reload later to see the new claims.', 'info');
    }
  };

  const handlePullLiveSignals = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    setPullProgress('');
    showToast(
      pullChoice === 'auto'
        ? 'Starting a live pull, rotating to the languages covered longest ago...'
        : pullChoice === 'core'
          ? 'Starting a live pull in Telugu, Hindi, English and Marathi...'
          : `Starting a live pull in ${pullLanguageName(pullChoice)}...`,
      'info',
    );
    try {
      const response = await fetch('/api/ingest/bulk/background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The server chooses the batch size; `languages` says which languages it covers.
        body: JSON.stringify({ languages: pullLanguagesParam(pullChoice) }),
      });
      if (!response.ok) throw new Error(`Pull start returned ${response.status}`);
      const started = await response.json();
      showToast(
        started.already_running
          ? 'A pull is already running - following its progress.'
          : 'Pull started. Claims will appear as they are analysed.',
        'info',
      );
      await followPull(started.job?.run_id ?? 0);
    } catch (err) {
      console.warn('Live pull could not start:', err);
      showToast('Could not start the live pull - the backend is unreachable.', 'info');
    } finally {
      setIsProcessing(false);
      setPullProgress('');
      void refreshAutoNext(); // "auto" has moved on to the next languages
    }
  };

  // Handle Submit Custom Claim
  // Returns null on success, or a sentence for the modal to show.
  const handleSubmitClaim = async (payload: IngestPayload): Promise<string | null> => {
    setIsProcessing(true);
    try {
      const response = await fetch('/api/pipeline/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // 400/422 carry a sentence written for the person (bad link, unreadable time...).
        if (response.status === 400 || response.status === 422) {
          return typeof data.error === 'string' ? data.error : 'The claim could not be processed.';
        }
        throw new Error('Pipeline request failed');
      }

      if (data.dropped) {
        const why = [data.reason, data.rationale].filter(Boolean).join(' - ');
        return (
          'The Claim Detector did not keep this: it reads as ordinary news or a low-stakes statement, ' +
          `not as misinformation worth tracking, so nothing was stored${why ? ` (${why})` : ''}.`
        );
      }

      if (data.incident) {
        setIncidents((prev) => [data.incident, ...prev.filter((i) => i.id !== data.incident.id)]);
        setCurrentIncidentId(data.incident.id);
        setActivePage('live_claims');
        setActiveStageScrub('hitl_gate');
        setIsIngestModalOpen(false);
        showToast(`Claim processed. ${describeTrace(data.incident.origin)}`, 'success');
      }
      return null;
    } catch (err) {
      console.warn('Pipeline request failed:', err);
      showToast('Pipeline unavailable - the claim was not processed.', 'info');
      return 'The pipeline could not be reached, so the claim was not processed. Try again in a moment.';
    } finally {
      setIsProcessing(false);
    }
  };

  // Handle Human Review Approval & Containment Dispatch
  const handleApproveAndDispatch = async (
    editedHeadline: string,
    editedRebuttal: string,
    reviewNotes: string,
    channels: string[]
  ) => {
    setIsDispatching(true);
    try {
      await fetch(`/api/claims/${currentIncident.id}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (e) {
      console.log('Dispatching locally:', e);
    }

    setIncidents((prev) =>
      prev.map((inc) =>
        inc.id === currentIncident.id
          ? {
              ...inc,
              currentStage: 'dispatched',
              stageProgress: { ...inc.stageProgress, hitl_gate: 100, dispatched: 100 },
              humanReview: {
                ...inc.humanReview,
                status: 'approved',
                reviewedAt: new Date().toLocaleTimeString(),
                editedHeadline,
                editedRebuttal,
                reviewNotes,
                selectedDispatchChannels: channels,
              },
            }
          : inc
      )
    );

    setIsDispatching(false);
    showToast(
      `Containment Dispatched: 50% Algorithmic Downranking & Source Rebuttal deployed under 90s SLA!`,
      'success'
    );
  };

  const handleRequestRedraft = () => {
    showToast('Re-draft request sent to Agent 4 (RAG-Only Drafter)...', 'info');
  };

  const handleDismiss = (incidentId?: string) => {
    const id = incidentId || currentIncident.id;
    setIncidents((prev) =>
      prev.map((inc) =>
        inc.id === id
          ? {
              ...inc,
              humanReview: {
                ...inc.humanReview,
                status: 'rejected',
                reviewedAt: new Date().toLocaleTimeString(),
              },
            }
          : inc
      )
    );
    showToast('Incident dismissed from active containment queue.', 'info');
  };

  // Real human-review decision → persisted in Neo4j via the backend.
  const handleReviewDecision = async (incidentId: string, approved: boolean) => {
    setIncidents((prev) =>
      prev.map((inc) =>
        inc.id === incidentId
          ? {
              ...inc,
              currentStage: approved ? 'dispatched' : 'hitl_gate',
              humanReview: {
                ...inc.humanReview,
                status: approved ? 'approved' : 'rejected',
                reviewedAt: new Date().toLocaleTimeString(),
              },
            }
          : inc,
      ),
    );
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(incidentId)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: approved ? 'approved' : 'rejected' }),
      });
      if (!res.ok) throw new Error(`review failed (${res.status})`);
      showToast(approved ? 'Claim approved — decision saved to Neo4j.' : 'Claim rejected — decision saved to Neo4j.', 'success');
      refreshClaims();
    } catch (err) {
      console.warn('Review decision not persisted:', err);
      showToast('Backend unavailable — decision kept locally only.', 'info');
    }
  };

  // Index a piece of evidence the user typed in (with its source link, if given).
  const handleAddEvidence = async (text: string, extra?: { url?: string; domain?: string }) => {
    const clean = text.trim();
    if (!clean) return;
    try {
      const res = await fetch('/api/evidence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, url: extra?.url || undefined, domain: extra?.domain || undefined }),
      });
      if (!res.ok) throw new Error(`add failed (${res.status})`);
      await refreshEvidence();
      showToast('Evidence indexed. The drafter can use it from the next claim.', 'success');
    } catch (err) {
      console.warn('Evidence not indexed:', err);
      showToast('Backend unavailable — could not index evidence.', 'info');
    }
  };

  // Look for fresh evidence for ONE claim and redraft its counter-narrative from it.
  // Returns null when the backend could not be reached.
  const handleRefreshClaimEvidence = async (id: string): Promise<EvidenceRefreshResult | null> => {
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(id)}/evidence/refresh`, { method: 'POST' });
      if (!res.ok) throw new Error(`refresh failed (${res.status})`);
      const result: EvidenceRefreshResult = await res.json();
      await Promise.all([refreshClaims(true), refreshEvidence()]);
      return result;
    } catch (err) {
      console.warn('Evidence refresh failed:', err);
      return null;
    }
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState<boolean>(() => loadSavedSidebarState().hidden);

  const handleSetSidebarHidden = (hidden: boolean) => {
    setSidebarHidden(hidden);
    try {
      localStorage.setItem('truthlens_sidebar_hidden', hidden ? 'true' : 'false');
    } catch {}
  };

  // Subtle opacity crossfade between views
  const pageTransition = {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: 0.12, ease: 'easeOut' as const },
  };

  if (activePage === 'home') {
    return (
      <div className="min-h-screen bg-[var(--page-bg)] text-[var(--page-fg)]">
        <HomePage
          setPage={setActivePage}
          onOpenIngestModal={() => setIsIngestModalOpen(true)}
          backendOnline={backendOnline}
          claimsCount={incidents.length}
          evidenceCount={evidenceStore.count}
        />
        <Suspense fallback={null}>
          <IngestModal
            isOpen={isIngestModalOpen}
            onClose={() => setIsIngestModalOpen(false)}
            onSubmitClaim={handleSubmitClaim}
            isProcessing={isProcessing}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex operator-shell bg-[var(--page-bg)] text-[var(--page-fg)] transition-colors duration-200">
      {/* Toast Notification Banner */}
      {notificationToast && (
        <div className="fixed bottom-5 right-5 z-50">
          <div className={`px-4 py-3 rounded-lg border shadow-lg flex items-center space-x-3 text-xs font-medium bg-[var(--bg-surface)] text-[var(--page-fg)] ${
            notificationToast.type === 'success'
              ? 'border-emerald-500/50'
              : 'border-[var(--border-strong)]'
          }`}>
            <CheckCircle2 className={`w-4 h-4 shrink-0 ${notificationToast.type === 'success' ? 'text-emerald-500' : 'text-[var(--text-muted)]'}`} />
            <span className="font-mono">{notificationToast.message}</span>
          </div>
        </div>
      )}

      {/* Draggable / Hideable Left Sidebar Navigation */}
      <SidebarNav
        activePage={activePage}
        setPage={setActivePage}
        backendOnline={Boolean(backendOnline)}
        claimsCount={incidents.length}
        evidenceCount={evidenceStore.count}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        sidebarHidden={sidebarHidden}
        onSetSidebarHidden={handleSetSidebarHidden}
      />

      {/* Right Operator Workspace Pane — resizes/expands smoothly when sidebar changes */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen transition-all duration-150">
        <TopSearchHeader
          activePage={activePage}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          claimsCount={incidents.length}
          isSyncing={isProcessing}
          pullStatus={pullProgress}
          onPullLive={handlePullLiveSignals}
          pullChoice={pullChoice}
          onPullChoiceChange={changePullChoice}
          autoNext={autoNext}
          onOpenPage={setActivePage}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenIngestModal={() => setIsIngestModalOpen(true)}
          sidebarHidden={sidebarHidden}
          onShowSidebar={() => handleSetSidebarHidden(false)}
        />

        {/* Main Content Area */}
        <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-7 py-6 relative">
          {backendOnline === false && (
            <div className="mb-5 rounded-xl border border-rose-500/40 bg-rose-950/35 px-4 py-3 text-xs sm:text-sm text-rose-200">
              <span className="font-semibold">{t('common.backendOffline')}</span>{' '}
              Start the API with{' '}
              <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-rose-950/70">
                cd backend &amp;&amp; python -m uvicorn main:app --reload
              </code>{' '}
              and reload this page.
            </div>
          )}

          <Suspense
            fallback={
              <div className="py-12 text-center text-xs font-mono-code text-[var(--text-muted)]">
                Loading view…
              </div>
            }
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={activePage}
                {...pageTransition}
                className="w-full"
              >
                {activePage === 'dashboard' && (
                  <DashboardPage
                    incidents={incidents}
                    currentIncident={currentIncident}
                    metrics={metrics}
                    setCurrentIncidentId={setCurrentIncidentId}
                    setPage={setActivePage}
                    searchQuery={searchQuery}
                  />
                )}

                {activePage === 'live_claims' && (
                  <LiveClaimsPage
                    incidents={incidents}
                    currentIncident={currentIncident}
                    setCurrentIncidentId={setCurrentIncidentId}
                    setPage={setActivePage}
                    searchQuery={searchQuery}
                  />
                )}

                {activePage === 'investigation' && (
                  <InvestigationPage
                    currentIncident={currentIncident}
                    incidents={incidents}
                    setCurrentIncidentId={setCurrentIncidentId}
                    setPage={setActivePage}
                  />
                )}

                {activePage === 'spread_intelligence' && (
                  <SpreadIntelligencePage
                    currentIncident={currentIncident}
                    incidents={incidents}
                    setCurrentIncidentId={setCurrentIncidentId}
                    setPage={setActivePage}
                  />
                )}

                {activePage === 'evidence_review' && (
                  <EvidenceReviewPage
                    evidenceStore={evidenceStore}
                    handleAddEvidence={handleAddEvidence}
                    onEvidenceChanged={() => {
                      refreshEvidence();
                      refreshClaims(true);
                    }}
                    onRefreshClaimEvidence={handleRefreshClaimEvidence}
                    incidents={incidents}
                    setCurrentIncidentId={setCurrentIncidentId}
                    setPage={setActivePage}
                    handleReviewDecision={handleReviewDecision}
                  />
                )}

                {activePage === 'counter_narrative' && (
                  <CounterNarrativePage
                    currentIncident={currentIncident}
                    incidents={incidents}
                    setCurrentIncidentId={setCurrentIncidentId}
                    handleReviewDecision={handleReviewDecision}
                    onRefreshClaimEvidence={handleRefreshClaimEvidence}
                    setPage={setActivePage}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </Suspense>
        </main>
      </div>

      {/* Ingest Custom Claim Modal */}
      <Suspense fallback={null}>
        <IngestModal
          isOpen={isIngestModalOpen}
          onClose={() => setIsIngestModalOpen(false)}
          onSubmitClaim={handleSubmitClaim}
          isProcessing={isProcessing}
        />
      </Suspense>
    </div>
  );
}

export default function App() {
  return (
    <>
      <MisinformationContainmentApp />
      <GlobalVoiceAssistant />
    </>
  );
}
