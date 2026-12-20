import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, PanelLeft, RefreshCw, UploadCloud, Wifi, WifiOff, X } from 'lucide-react';
import { TruthLensEyeMark } from '../GlassIcons3D';
import {
  VoiceSessionManager,
  type VoiceSessionSnapshot,
} from '../../services/voice/VoiceSessionManager';
import {
  VOICE_LANGUAGES,
  getVoiceLanguageLabel,
  loadSavedVoiceLanguage,
  saveVoiceLanguage,
} from '../../services/voice/languages';
import { VoiceOrb } from './VoiceOrb';
import { VoiceVisualizer } from './VoiceVisualizer';
import { VoiceTranscript } from './VoiceTranscript';
import { VoiceConclusionCard } from './VoiceConclusionCard';
import { DetailedAnalyticsPanel } from './DetailedAnalyticsPanel';
import { VoiceControls } from './VoiceControls';
import { MediaUploadVerifier } from '../MediaUploadVerifier';
import {
  VoiceHistorySidebar,
  deriveChatTitle,
  loadSavedVoiceChats,
  parseSharedChatFromUrl,
  persistVoiceChats,
  type SavedVoiceChat,
} from './VoiceHistorySidebar';

interface VoiceAssistantPageProps {
  onExit: () => void;
}

export const VoiceAssistantPage: React.FC<VoiceAssistantPageProps> = ({ onExit }) => {
  const managerRef = useRef<VoiceSessionManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new VoiceSessionManager();
  }

  const [snap, setSnap] = useState<VoiceSessionSnapshot>(() => managerRef.current!.getSnapshot());
  const [selectedLang, setSelectedLang] = useState<string>(() => loadSavedVoiceLanguage());
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [chats, setChats] = useState<SavedVoiceChat[]>(() => loadSavedVoiceChats());
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const skipNextSaveRef = useRef(false);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    persistVoiceChats(chats);
  }, [chats]);

  // Import shared voice chat if present in URL
  useEffect(() => {
    const shared = parseSharedChatFromUrl();
    if (!shared) return;
    skipNextSaveRef.current = true;
    setChats((prev) => [shared, ...prev]);
    setActiveChatId(shared.id);
    setSelectedLang(shared.language);
    managerRef.current?.loadConversation(shared.transcript, shared.latestEvidence, shared.evidenceHistory);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('voice_chat');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history API errors
    }
  }, []);

  // Auto-save active conversation whenever transcript or evidence changes
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (snap.transcript.length === 0) return;

    const now = new Date().toISOString();
    const currentId = activeChatIdRef.current;

    if (!currentId) {
      const newId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeChatIdRef.current = newId;
      setActiveChatId(newId);
      const entry: SavedVoiceChat = {
        id: newId,
        title: deriveChatTitle(snap.transcript),
        createdAt: now,
        updatedAt: now,
        pinned: false,
        language: selectedLang,
        transcript: snap.transcript,
        latestEvidence: snap.latestEvidence,
        evidenceHistory: snap.evidenceHistory,
      };
      setChats((prev) => [entry, ...prev]);
      return;
    }

    setChats((prev) => {
      const idx = prev.findIndex((c) => c.id === currentId);
      if (idx === -1) return prev;
      const existing = prev[idx];
      const next: SavedVoiceChat = {
        ...existing,
        title: deriveChatTitle(snap.transcript),
        updatedAt: now,
        language: selectedLang,
        transcript: snap.transcript,
        latestEvidence: snap.latestEvidence,
        evidenceHistory: snap.evidenceHistory,
      };
      const copy = [...prev];
      copy[idx] = next;
      return copy;
    });
  }, [snap.transcript, snap.latestEvidence, snap.evidenceHistory, selectedLang]);

  useEffect(() => {
    const manager = managerRef.current!;
    const unsub = manager.subscribe((next) => {
      setSnap(next);
      if (next.language) {
        setSelectedLang((prev) => (prev === next.language ? prev : next.language));
      }
      if (next.detailedModeRequested) {
        setDetailsExpanded(true);
      }
    });
    void manager.start(selectedLang);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void handleExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsub();
      void manager.endSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleExit = async () => {
    await managerRef.current?.endSession();
    onExit();
  };

  const handleLanguageChange = (code: string) => {
    setSelectedLang(code);
    saveVoiceLanguage(code);
    managerRef.current?.setLanguage(code);
  };

  const handleReconnect = () => {
    void managerRef.current?.endSession().then(() => managerRef.current?.start(selectedLang));
  };

  const handleNewChat = () => {
    skipNextSaveRef.current = true;
    activeChatIdRef.current = null;
    setActiveChatId(null);
    setDetailsExpanded(false);
    managerRef.current?.resetConversation();
    if (window.innerWidth < 1024) setSidebarOpen(false);
  };

  const handleSelectChat = (chat: SavedVoiceChat) => {
    skipNextSaveRef.current = true;
    activeChatIdRef.current = chat.id;
    setActiveChatId(chat.id);
    setDetailsExpanded(Boolean(chat.latestEvidence));
    managerRef.current?.loadConversation(
      chat.transcript,
      chat.latestEvidence,
      chat.evidenceHistory || [],
    );
    if (window.innerWidth < 1024) setSidebarOpen(false);
  };

  const handleTogglePin = (chatId: string) => {
    setChats((prev) =>
      prev.map((c) => (c.id === chatId ? { ...c, pinned: !c.pinned } : c)),
    );
  };

  const handleDeleteChat = (chatId: string) => {
    setChats((prev) => prev.filter((c) => c.id !== chatId));
    if (activeChatIdRef.current === chatId) {
      handleNewChat();
    }
  };

  const indiaLanguages = VOICE_LANGUAGES.filter((l) => l.group === 'india');
  const globalLanguages = VOICE_LANGUAGES.filter((l) => l.group === 'global');

  return (
    <div
      className="fixed inset-0 z-50 flex bg-[var(--page-bg)] text-[var(--page-fg)] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="TruthLens Voice Intelligence Assistant"
    >
      <VoiceHistorySidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        chats={chats}
        activeChatId={activeChatId}
        onNewChat={handleNewChat}
        onSelectChat={handleSelectChat}
        onTogglePin={handleTogglePin}
        onDeleteChat={handleDeleteChat}
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-y-auto">
      {/* Top Bar: Sidebar Toggle, Exit, Branding, Language, Connection */}
      <header className="sticky top-0 z-20 shrink-0 h-[66px] px-4 sm:px-7 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 backdrop-blur-md flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Show chat history sidebar"
              title="Show chat history"
              className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--page-fg)] cursor-pointer transition-colors"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleExit}
            aria-label="Exit voice assistant"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--page-fg)] cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Exit</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <TruthLensEyeMark className="w-6 h-6 shrink-0" />
            <div className="truncate">
              <span className="text-sm sm:text-base font-bold tracking-tight">
                Truth<span className="text-[var(--accent-primary)]">Lens</span>
              </span>
              <span className="hidden sm:inline text-xs text-[var(--text-muted)] ml-2">
                Voice Intelligence
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Language selector */}
          <div className="relative">
            <select
              value={selectedLang}
              onChange={(e) => handleLanguageChange(e.target.value)}
              aria-label="Preferred voice language"
              className="appearance-none pl-3 pr-7 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer max-w-[165px] sm:max-w-[210px] truncate"
            >
              <option value="auto">Auto-detect language</option>
              <optgroup label="India &amp; Mixed Languages">
                {indiaLanguages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label === l.native ? l.label : `${l.label} · ${l.native}`}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Global Languages">
                {globalLanguages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label} · {l.native}
                  </option>
                ))}
              </optgroup>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {/* Connection status */}
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium ${
              snap.connected
                ? 'bg-[var(--accent-tint)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                : snap.state === 'ERROR'
                ? 'bg-rose-500/12 border-rose-500/40 text-rose-600 dark:text-rose-400'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)]'
            }`}
          >
            {snap.connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">
              {snap.connected ? 'Live' : snap.state === 'CONNECTING' ? 'Connecting' : 'Offline'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-6 flex flex-col justify-between gap-6">
        {/* Error / Reconnect Banner */}
        {snap.errorMessage && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-300">
            <span>{snap.errorMessage}</span>
            <button
              type="button"
              onClick={handleReconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-600 dark:text-rose-200 font-medium cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reconnect</span>
            </button>
          </div>
        )}

        {/* Central Voice Orb & Real-Time Waveform */}
        <section className="flex flex-col items-center justify-center py-2 space-y-2">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">
            {selectedLang === 'auto' && snap.detectedLanguage
              ? `Auto-detect · Detected: ${getVoiceLanguageLabel(snap.detectedLanguage)}`
              : getVoiceLanguageLabel(selectedLang)}
            {snap.activeToolName ? ` · running ${snap.activeToolName}` : ''}
          </div>
          <VoiceOrb
            state={snap.state}
            inputLevel={snap.inputLevel}
            outputLevel={snap.outputLevel}
            muted={snap.muted}
            onTap={() => {
              if (snap.state === 'SPEAKING') {
                managerRef.current?.interruptPlayback();
              } else if (!snap.connected && snap.state !== 'CONNECTING') {
                handleReconnect();
              } else {
                managerRef.current?.toggleMute();
              }
            }}
          />
          <VoiceVisualizer
            state={snap.state}
            inputLevel={snap.inputLevel}
            outputLevel={snap.outputLevel}
            muted={snap.muted}
          />
        </section>

        {/* Conversation Transcript + Conclusion Card + Expandable Detailed Analytics */}
        <section className="space-y-4">
          <VoiceTranscript
            entries={snap.transcript}
            connected={snap.connected}
            onQuickPrompt={(q) => managerRef.current?.sendTextMessage(q)}
          />

          {snap.latestEvidence && (
            <div className="space-y-2.5">
              <VoiceConclusionCard
                evidence={snap.latestEvidence}
                expanded={detailsExpanded}
                onToggleExpand={() => setDetailsExpanded((v) => !v)}
                onRequestSpokenDetails={() => managerRef.current?.requestDetailedAnalytics()}
                connected={snap.connected}
              />
              {detailsExpanded && (
                <DetailedAnalyticsPanel
                  evidence={snap.latestEvidence}
                  transcript={snap.transcript}
                />
              )}
            </div>
          )}
        </section>

        {/* Optional Inline Multimodal Upload & Forensic Extraction Layer */}
        {uploadOpen && (
          <section className="max-w-3xl mx-auto w-full rounded-2xl border border-[var(--accent-primary)]/35 bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3 shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UploadCloud className="w-4 h-4 text-[var(--accent-primary)]" />
                <span className="text-xs sm:text-sm font-semibold text-[var(--page-fg)]">
                  Upload Image, Video, Audio, PDF, Doc, CSV or Link for Voice Inspection
                </span>
              </div>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                aria-label="Close upload drawer"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <MediaUploadVerifier
              compact
              onResult={(res) => {
                managerRef.current?.injectUploadedVerification(res);
                setDetailsExpanded(true);
                setUploadOpen(false);
              }}
            />
          </section>
        )}

        {/* Bottom Controls */}
        <footer className="pt-2 pb-4">
          <VoiceControls
            state={snap.state}
            connected={snap.connected}
            muted={snap.muted}
            paused={snap.paused}
            onToggleMute={() => managerRef.current?.toggleMute()}
            onTogglePause={() => managerRef.current?.togglePause()}
            onInterrupt={() => managerRef.current?.interruptPlayback()}
            onEnd={handleExit}
            onSendText={(txt) => managerRef.current?.sendTextMessage(txt)}
            uploadOpen={uploadOpen}
            onToggleUpload={() => setUploadOpen((v) => !v)}
          />
        </footer>
      </main>
      </div>
    </div>
  );
};
