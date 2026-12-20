import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutGrid,
  Search,
  Share2,
  ClipboardCheck,
  Shield,
  Settings,
  RefreshCw,
  Plus,
  Bell,
  Moon,
  Sun,
  X,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  GripVertical,
  UserCircle,
  Scale,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { MainAppPage, canEditFeature, hasFeatureAccess, type AuthUser } from '../types';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { LANGUAGES, PRIMARY_LANGUAGES } from '../i18n/translations';
import { isPullChoice, type PullChoice } from '../lib/pullLanguages';
import {
  ALERT_PREFS_EVENT,
  loadAlertPreferences,
  saveAlertPreferences,
  triggerAlertCue,
  unlockAlertAudio,
  type AlertPreferences,
  type AlertVoiceLanguage,
} from '../lib/alertCue';
import { TruthLensEyeMark } from './GlassIcons3D';
import { LanguageDropdown } from './LanguageDropdown';

const SIDEBAR_WIDTH_KEY = 'truthlens_sidebar_width';
const SIDEBAR_HIDDEN_KEY = 'truthlens_sidebar_hidden';
const DEFAULT_SIDEBAR_WIDTH = 235;
const MIN_SIDEBAR_WIDTH = 176;
const MAX_SIDEBAR_WIDTH = 360;
const HIDE_SNAP_PX = 110;

export function loadSavedSidebarState(): { width: number; hidden: boolean } {
  try {
    const rawW = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    const width =
      Number.isFinite(rawW) && rawW >= MIN_SIDEBAR_WIDTH && rawW <= MAX_SIDEBAR_WIDTH
        ? rawW
        : DEFAULT_SIDEBAR_WIDTH;
    const hidden = localStorage.getItem(SIDEBAR_HIDDEN_KEY) === 'true';
    return { width, hidden };
  } catch {
    return { width: DEFAULT_SIDEBAR_WIDTH, hidden: false };
  }
}

interface SidebarNavProps {
  activePage: MainAppPage;
  setPage: (page: MainAppPage) => void;
  currentUser?: AuthUser | null;
  backendOnline: boolean;
  claimsCount: number;
  evidenceCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  sidebarHidden: boolean;
  onSetSidebarHidden: (hidden: boolean) => void;
}

interface TopSearchHeaderProps {
  activePage: MainAppPage;
  currentUser?: AuthUser | null;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  claimsCount: number;
  /** Number of critical/high claims currently awaiting review (pulses the bell). */
  urgentCount?: number;
  isSyncing: boolean;
  /** Progress text shown beside the sync icon while a pull runs, e.g. "3/10". */
  pullStatus?: string;
  onPullLive: (choice: PullChoice) => void;
  /** Which languages Pull Live covers: "auto" (rotate), "core" (the original four) or one language. */
  pullChoice: PullChoice;
  onPullChoiceChange: (choice: PullChoice) => void;
  /** Language codes "auto" would cover on the next pull (from the backend), for the hint. */
  autoNext?: string[];
  onOpenPage: (page: MainAppPage) => void;
  onOpenMobileNav: () => void;
  onOpenIngestModal: () => void;
  sidebarHidden?: boolean;
  onShowSidebar?: () => void;
}

const SIDEBAR_ITEMS: Array<{
  id: MainAppPage;
  labelKey: string;
  fallback: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', labelKey: 'nav.dashboard', fallback: 'Dashboard', icon: LayoutGrid },
  { id: 'investigation', labelKey: 'nav.investigation', fallback: 'Investigation', icon: Search },
  {
    id: 'spread_intelligence',
    labelKey: 'nav.spread',
    fallback: 'Spread Intelligence',
    icon: Share2,
  },
  {
    id: 'evidence_review',
    labelKey: 'nav.evidence',
    fallback: 'Evidence Review',
    icon: ClipboardCheck,
  },
  {
    id: 'human_review',
    labelKey: 'nav.humanReview',
    fallback: 'Human Review',
    icon: Scale,
  },
  {
    id: 'counter_narrative',
    labelKey: 'nav.counterNarrative',
    fallback: 'Counter Narrative',
    icon: Shield,
  },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activePage,
  setPage,
  currentUser = null,
  backendOnline,
  claimsCount,
  evidenceCount,
  mobileOpen,
  onCloseMobile,
  sidebarHidden,
  onSetSidebarHidden,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t, tr } = useLanguage();
  const [showSettings, setShowSettings] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSavedSidebarState().width);
  const [isDragging, setIsDragging] = useState(false);
  const dragWidthRef = useRef(sidebarWidth);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    dragWidthRef.current = sidebarWidth;
  }, [sidebarWidth]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  const persistWidth = (w: number) => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(w));
    } catch {}
  };

  const startResizeDrag = (e: React.PointerEvent<HTMLElement>, fromCollapsed: boolean) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const startX = e.clientX;
    let moved = false;
    setIsDragging(true);

    const onMove = (evt: PointerEvent) => {
      if (Math.abs(evt.clientX - startX) > 3) moved = true;
      const x = evt.clientX;
      if (x < HIDE_SNAP_PX) {
        onSetSidebarHidden(true);
      } else {
        const clamped = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(x)));
        onSetSidebarHidden(false);
        setSidebarWidth(clamped);
        dragWidthRef.current = clamped;
      }
    };

    const onUp = (evt: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      cleanupRef.current = null;
      setIsDragging(false);

      if (!moved && fromCollapsed) {
        onSetSidebarHidden(false);
        return;
      }
      if (evt.clientX >= HIDE_SNAP_PX) {
        persistWidth(dragWidthRef.current);
      }
    };

    cleanupRef.current?.();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  };

  const selectPage = (p: MainAppPage) => {
    setPage(p);
    onCloseMobile();
  };

  const renderNavItem = (item: {
    id: MainAppPage;
    labelKey: string;
    fallback: string;
    icon: React.FC<{ className?: string }>;
  }) => {
    const Icon = item.icon;
    const isActive = activePage === item.id;
    return (
      <button
        key={item.id}
        type="button"
        data-tour={`nav-${item.id}`}
        onClick={() => selectPage(item.id)}
        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium transition-all cursor-pointer text-left border ${
          isActive
            ? 'bg-[var(--accent-primary)]/12 border-[var(--accent-primary)]/35 text-[var(--page-fg)] shadow-[inset_3px_0_0_var(--accent-primary)]'
            : 'border-transparent text-[var(--text-muted)] hover:text-[var(--page-fg)] hover:bg-white/[0.04]'
        }`}
      >
        <Icon
          className={`w-[17px] h-[17px] shrink-0 ${
            isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
          }`}
        />
        <span className="truncate">{t(item.labelKey) || item.fallback}</span>
      </button>
    );
  };

  const renderSidebarBody = (widthPx?: number) => (
    <aside
      style={widthPx ? { width: `${widthPx}px` } : { width: '235px' }}
      className="h-full flex flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] select-none"
    >
      {/* Brand header + hide sidebar toggle */}
      <div className="h-[68px] px-4 flex items-center justify-between shrink-0 gap-2">
        <button
          type="button"
          onClick={() => selectPage('home')}
          className="flex items-center gap-2.5 cursor-pointer focus:outline-none min-w-0"
          title="Return to TruthLens home"
        >
          <TruthLensEyeMark className="w-7 h-7 shrink-0" />
          <span className="text-[18px] font-bold tracking-tight text-[var(--page-fg)] truncate">
            Truth<span className="text-[var(--accent-primary)]">Lens</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSetSidebarHidden(true)}
          className="hidden lg:inline-flex p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--page-fg)] hover:bg-white/[0.05] cursor-pointer transition-colors"
          title={tr('Hide sidebar (or drag border left)')}
          aria-label="Hide sidebar"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--page-fg)]"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Workspace Tabs */}
      <nav className="flex-1 px-3 py-4 space-y-1.5 overflow-y-auto" aria-label="Workspace sections">
        {SIDEBAR_ITEMS.filter((item) => hasFeatureAccess(currentUser, item.id)).map(renderNavItem)}
      </nav>

      {/* Bottom Profile + Settings + Light/Dark Pill Switch */}
      <div className="px-4 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3 shrink-0 relative">
        <button
          type="button"
          data-tour="nav-profile"
          onClick={() => selectPage('profile')}
          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13.5px] font-medium transition-all cursor-pointer text-left border ${
            activePage === 'profile'
              ? 'bg-[var(--accent-primary)]/12 border-[var(--accent-primary)]/35 text-[var(--page-fg)] shadow-[inset_3px_0_0_var(--accent-primary)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--page-fg)] hover:bg-white/[0.04]'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            {currentUser?.avatar_url ? (
              <img
                src={currentUser.avatar_url}
                alt={currentUser.name}
                className="w-5 h-5 rounded-full object-cover shrink-0 border border-[var(--border-subtle)]"
              />
            ) : (
              <UserCircle
                className={`w-[17px] h-[17px] shrink-0 ${
                  activePage === 'profile' ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                }`}
              />
            )}
            <span className="truncate">{tr('Profile')}</span>
          </span>
          {currentUser && (
            <span
              className="w-2 h-2 rounded-full bg-[var(--accent-primary)] shrink-0"
              title={currentUser.name}
            />
          )}
        </button>

        {showSettings && (
          <div className="mb-2 p-3 rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11.5px] space-y-2.5 shadow-xl">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{tr('Backend API')}</span>
                <span className={backendOnline ? 'text-[var(--accent-primary)] font-medium' : 'text-amber-700 dark:text-amber-400 font-medium'}>
                  {backendOnline ? tr('Online') : tr('Offline')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{tr('Tracked Claims')}</span>
                <span className="font-mono-code text-[var(--page-fg)]">{claimsCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{tr('Indexed Docs')}</span>
                <span className="font-mono-code text-[var(--page-fg)]">{evidenceCount}</span>
              </div>
            </div>

            <div className="flex items-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-0.5">
              {PRIMARY_LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => setLang(l.code)}
                  className={`flex-1 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    lang === l.code
                      ? 'bg-[var(--accent-primary)]/18 text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--page-fg)]'
                  }`}
                >
                  {l.native}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            className="inline-flex items-center gap-2.5 text-[13.5px] font-medium text-[var(--text-muted)] hover:text-[var(--page-fg)] transition-colors cursor-pointer"
          >
            <Settings className="w-4 h-4" />
            <span>{tr('Settings')}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            role="switch"
            aria-checked={theme === 'light'}
            aria-label="Toggle color theme"
            className={`relative w-12 h-6 rounded-full border transition-colors cursor-pointer flex items-center px-1 ${
              theme === 'dark'
                ? 'bg-[var(--bg-sunken)] border-[var(--accent-primary)]/40 justify-start'
                : 'bg-[var(--bg-navbar)] border-[var(--border-strong)] justify-end'
            }`}
          >
            <span className="w-4.5 h-4.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-fg)] flex items-center justify-center shadow-sm">
              {theme === 'dark' ? <Moon className="w-2.5 h-2.5" /> : <Sun className="w-2.5 h-2.5" />}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop Sidebar: draggable resize + drag-to-hide / drag-to-show */}
      <div className="hidden lg:flex shrink-0 sticky top-0 h-screen relative z-20">
        {sidebarHidden ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Drag or click to show sidebar"
            title={tr('Click or drag right to open sidebar')}
            onPointerDown={(e) => startResizeDrag(e, true)}
            className="w-3.5 h-full bg-[var(--bg-sidebar)]/80 border-r border-[var(--border-subtle)] hover:w-4 hover:bg-[var(--accent-primary)]/12 hover:border-[var(--accent-primary)]/40 cursor-col-resize flex items-center justify-center transition-all group"
          >
            <GripVertical className="w-3 h-3 text-[var(--text-muted)] group-hover:text-[var(--accent-primary)]" />
          </div>
        ) : (
          <div className={`relative h-full flex ${isDragging ? '' : 'transition-[width] duration-150'}`}>
            {renderSidebarBody(sidebarWidth)}
            {/* Right-edge resize / drag-to-hide handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize or hide sidebar"
              title={tr('Drag to resize sidebar, or drag left to hide')}
              onPointerDown={(e) => startResizeDrag(e, false)}
              onDoubleClick={() => {
                setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
                persistWidth(DEFAULT_SIDEBAR_WIDTH);
              }}
              className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-[var(--accent-primary)]/35 active:bg-[var(--accent-primary)]/55 transition-colors flex items-center justify-center group z-30"
            >
              <span className="w-0.5 h-8 rounded-full bg-[var(--border-strong)] opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
          </div>
        )}
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{renderSidebarBody()}</div>
        </div>
      )}
    </>
  );
};

export const TopSearchHeader: React.FC<TopSearchHeaderProps> = ({
  activePage,
  currentUser = null,
  searchQuery,
  setSearchQuery,
  claimsCount,
  urgentCount = 0,
  isSyncing,
  pullStatus,
  onPullLive,
  pullChoice,
  onPullChoiceChange,
  autoNext = [],
  onOpenPage,
  onOpenMobileNav,
  onOpenIngestModal,
  sidebarHidden = false,
  onShowSidebar,
}) => {
  const { tr, lang } = useLanguage();
  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>(() => loadAlertPreferences(currentUser));

  useEffect(() => {
    setAlertPrefs(loadAlertPreferences(currentUser));
  }, [currentUser?.id, currentUser?.role, currentUser?.is_journalist]);

  useEffect(() => {
    const syncPrefs = (ev: Event) => {
      const detail = (ev as CustomEvent<AlertPreferences>).detail;
      if (detail) setAlertPrefs(detail);
    };
    window.addEventListener(ALERT_PREFS_EVENT, syncPrefs);
    return () => window.removeEventListener(ALERT_PREFS_EVENT, syncPrefs);
  }, []);

  const audioActive = alertPrefs.soundEnabled || alertPrefs.voiceEnabled;
  const toggleAlertAudio = () => {
    const turningOn = !audioActive;
    const next: AlertPreferences = {
      ...alertPrefs,
      soundEnabled: turningOn,
      voiceEnabled: turningOn,
      explicitlySet: true,
    };
    saveAlertPreferences(next);
    setAlertPrefs(next);
    if (turningOn) {
      unlockAlertAudio();
      triggerAlertCue(
        {
          level: 'official',
          cueKind: 'enabled',
          lang,
          force: true,
        },
        currentUser,
        next,
      );
    }
  };

  const handleVoiceLangChange = (nextLang: AlertVoiceLanguage) => {
    const next: AlertPreferences = {
      ...alertPrefs,
      voiceLang: nextLang,
      explicitlySet: true,
    };
    saveAlertPreferences(next);
    setAlertPrefs(next);
    if (next.soundEnabled || next.voiceEnabled) {
      unlockAlertAudio();
      triggerAlertCue(
        {
          level: 'critical',
          cueKind: 'test_critical',
          voiceLangOverride: nextLang,
          lang,
          force: true,
        },
        currentUser,
        { ...next, voiceEnabled: true },
      );
    }
  };
  return (
    <header className="sticky top-0 z-30 min-h-[64px] py-2 md:py-0 md:h-[68px] w-full bg-[var(--bg-navbar)] backdrop-blur-md border-b border-[var(--border-subtle)] px-3 sm:px-6 lg:px-8 flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5 sm:gap-4 transition-colors duration-200">
      <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-[200px] w-full md:w-auto">
        {sidebarHidden && onShowSidebar && (
          <button
            type="button"
            onClick={onShowSidebar}
            className="hidden lg:inline-flex p-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer transition-colors shrink-0"
            title={tr('Show sidebar')}
            aria-label="Show sidebar"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenMobileNav}
          className="lg:hidden p-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer shrink-0"
          aria-label="Open navigation menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Global Search Filter Bar */}
        <div className="relative flex-1 min-w-0 max-w-[460px]">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={tr('Search claims, sources or keywords...')}
            className="w-full h-9 sm:h-10 pl-9 pr-8 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)]/55 focus:outline-none text-xs sm:text-[13px] text-[var(--page-fg)] placeholder:text-[var(--text-muted)] transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Language Dropdown to the right side of the search box */}
        <LanguageDropdown variant="workspace" />
      </div>

      {/* Header Controls: Sync + Submit Claim + Large Live Claims Button with Red Bell */}
      <div className="flex items-center justify-end gap-2 sm:gap-2.5 w-full md:w-auto shrink-0">
        <select
          value={pullChoice}
          onChange={(e) => {
            const value = e.target.value;
            if (!isPullChoice(value)) return;
            onPullChoiceChange(value);
            if (hasFeatureAccess(currentUser, 'pull_live')) onPullLive(value);
          }}
          disabled={isSyncing}
          aria-label="Languages to pull"
          title={
            pullChoice === 'auto' && autoNext.length
              ? `${tr('Next pull covers')}: ${autoNext.map((c) => LANGUAGES.find((l) => l.code === c)?.label ?? c).join(', ')}`
              : tr('Choose which language Pull Live fetches claims in')
          }
          className="max-w-[190px] py-2 pl-3 pr-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11px] text-[var(--text-muted)] cursor-pointer disabled:opacity-55 shrink-0 outline-none focus:border-[var(--accent-primary)]"
        >
          <option value="auto">{tr('Auto (rotate languages)')}</option>
          <option value="core">{tr('Core: Telugu, Hindi, English, Marathi')}</option>
          {LANGUAGES.slice(0, 11).map((l) => (
            <option key={l.code} value={l.code}>
              {tr('Pull')}: {l.label}
            </option>
          ))}
        </select>

        {isSyncing && (
          <span className="inline-flex items-center gap-1.5 text-[var(--accent-primary)]" role="status">
            <RefreshCw className="w-4 h-4 animate-spin" />
            {pullStatus ? (
              <span className="max-w-[110px] truncate text-[11px] font-mono-code">{pullStatus}</span>
            ) : null}
          </span>
        )}

        {hasFeatureAccess(currentUser, 'pull_live') && canEditFeature(currentUser, 'pull_live') && (
          <button
            type="button"
            onClick={() => onPullLive()}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 p-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[#14E6B8] transition-colors cursor-pointer disabled:opacity-55 shrink-0"
            title={tr('Fetch fresh posts from NewsAPI, YouTube and RSS, then run the pipeline')}
            aria-label="Pull live claims"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[#14E6B8]' : ''}`} />
            {isSyncing && pullStatus ? (
              <span className="max-w-[110px] truncate text-[11px] font-mono-code text-[#14E6B8]">{pullStatus}</span>
            ) : null}
          </button>
        )}

        {hasFeatureAccess(currentUser, 'submit_claim') && canEditFeature(currentUser, 'submit_claim') && (
          <button
            type="button"
            onClick={onOpenIngestModal}
            className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>{tr('Submit Claim')}</span>
          </button>
        )}

        <div className="inline-flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleAlertAudio}
            className={`inline-flex items-center justify-center p-2 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              audioActive
                ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                : 'bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--page-fg)]'
            }`}
            title={
              audioActive
                ? tr('Alert buzzer & voice cues ON (click to mute)')
                : tr('Alert buzzer & voice cues muted (click to enable)')
            }
            aria-label={audioActive ? 'Mute alert audio cues' : 'Enable alert audio cues'}
            aria-pressed={audioActive}
          >
            {audioActive ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <select
            value={alertPrefs.voiceLang}
            onChange={(e) => handleVoiceLangChange(e.target.value as AlertVoiceLanguage)}
            aria-label="Alert buzzer voice language"
            title={tr('Choose spoken language for critical buzzer alerts (English, Hindi, Telugu, or all 3)')}
            className="h-8 sm:h-9 px-1.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--page-fg)] cursor-pointer outline-none focus:border-[var(--accent-primary)] shrink-0"
          >
            <option value="auto">{tr('Voice: Auto')}</option>
            <option value="en">EN</option>
            <option value="hi">हिंदी</option>
            <option value="te">తెలుగు</option>
            <option value="all">EN+HI+TE</option>
          </select>
        </div>

        {hasFeatureAccess(currentUser, 'live_claims') && (
          <button
            type="button"
            data-tour="live-claims-btn"
            onClick={() => onOpenPage('live_claims')}
            className={`relative inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 rounded-lg border text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 ${
              activePage === 'live_claims'
                ? 'bg-red-500/15 border-red-500/55 text-[var(--page-fg)] shadow-sm'
                : urgentCount > 0
                ? 'bg-rose-500/10 border-rose-500/55 hover:bg-rose-500/20 text-[var(--page-fg)]'
                : 'bg-[var(--bg-sunken)] border-red-500/35 hover:border-red-500/75 hover:bg-red-500/10 text-[var(--page-fg)]'
            }`}
            title={
              urgentCount > 0
                ? `${urgentCount} ${tr('urgent claim(s) awaiting review')}`
                : tr('Go to Live claims feed')
            }
            aria-label={urgentCount > 0 ? `Live claims (${urgentCount} urgent)` : 'Live claims'}
          >
            <span className="relative inline-flex">
              {urgentCount > 0 && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-60" />
              )}
              <Bell className="relative w-4 h-4 sm:w-4.5 sm:h-4.5 text-red-500 shrink-0" />
            </span>
            <span>{tr('Live claims')}</span>
            {claimsCount > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-white text-[10px] sm:text-[10.5px] font-bold leading-none ${urgentCount > 0 ? 'bg-rose-600' : 'bg-red-500'}`}>
                {claimsCount}
              </span>
            )}
          </button>
        )}
      </div>
    </header>
  );
};
