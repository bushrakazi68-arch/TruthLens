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
} from 'lucide-react';
import { MainAppPage } from '../types';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { LANGUAGES, PRIMARY_LANGUAGES } from '../i18n/translations';
import { isPullChoice, type PullChoice } from '../lib/pullLanguages';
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
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  claimsCount: number;
  isSyncing: boolean;
  /** Progress text shown beside the sync icon while a pull runs, e.g. "3/10". */
  pullStatus?: string;
  onPullLive: () => void;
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
    id: 'counter_narrative',
    labelKey: 'nav.counterNarrative',
    fallback: 'Counter Narrative',
    icon: Shield,
  },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activePage,
  setPage,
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
        onClick={() => selectPage(item.id)}
        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium transition-all cursor-pointer text-left border ${
          isActive
            ? 'bg-[#14E6B8]/12 border-[#14E6B8]/35 text-[var(--page-fg)] shadow-[inset_3px_0_0_#14E6B8]'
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
        {SIDEBAR_ITEMS.map(renderNavItem)}
      </nav>

      {/* Bottom Settings + Light/Dark Pill Switch */}
      <div className="px-4 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3 shrink-0 relative">
        {showSettings && (
          <div className="mb-2 p-3 rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11.5px] space-y-2.5 shadow-xl">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{tr('Backend API')}</span>
                <span className={backendOnline ? 'text-[#14E6B8] font-medium' : 'text-amber-400 font-medium'}>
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
                      ? 'bg-[#14E6B8]/18 text-[var(--accent-primary)]'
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
                ? 'bg-[#0C222D] border-[#14E6B8]/40 justify-start'
                : 'bg-[#E2ECF2] border-[#B8C8D4] justify-end'
            }`}
          >
            <span className="w-4.5 h-4.5 rounded-full bg-[#14E6B8] text-[#04211A] flex items-center justify-center shadow-sm">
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
            className="w-3.5 h-full bg-[var(--bg-sidebar)]/80 border-r border-[var(--border-subtle)] hover:w-4 hover:bg-[#14E6B8]/12 hover:border-[#14E6B8]/40 cursor-col-resize flex items-center justify-center transition-all group"
          >
            <GripVertical className="w-3 h-3 text-[var(--text-muted)] group-hover:text-[#14E6B8]" />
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
              className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-[#14E6B8]/35 active:bg-[#14E6B8]/55 transition-colors flex items-center justify-center group z-30"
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
  searchQuery,
  setSearchQuery,
  claimsCount,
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
  const { tr } = useLanguage();
  return (
    <header className="sticky top-0 z-30 min-h-[64px] py-2 md:py-0 md:h-[68px] w-full bg-[var(--bg-navbar)] backdrop-blur-md border-b border-[var(--border-subtle)] px-3 sm:px-6 lg:px-8 flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5 sm:gap-4 transition-colors duration-200">
      <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-[200px] w-full md:w-auto">
        {sidebarHidden && onShowSidebar && (
          <button
            type="button"
            onClick={onShowSidebar}
            className="hidden lg:inline-flex p-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[#14E6B8]/50 text-[var(--text-muted)] hover:text-[#14E6B8] cursor-pointer transition-colors shrink-0"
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
            className="w-full h-9 sm:h-10 pl-9 pr-8 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] focus:border-[#14E6B8]/55 focus:outline-none text-xs sm:text-[13px] text-[var(--page-fg)] placeholder:text-[var(--text-muted)] transition-colors"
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
          onChange={(e) => isPullChoice(e.target.value) && onPullChoiceChange(e.target.value)}
          disabled={isSyncing}
          aria-label="Languages to pull"
          title={
            pullChoice === 'auto' && autoNext.length
              ? `${tr('Next pull covers')}: ${autoNext.map((c) => LANGUAGES.find((l) => l.code === c)?.label ?? c).join(', ')}`
              : tr('Choose which language Pull Live fetches claims in')
          }
          className="max-w-[128px] py-2 pl-2 pr-1 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11px] text-[var(--text-muted)] cursor-pointer disabled:opacity-55 shrink-0 outline-none focus:border-[#14E6B8]"
        >
          <option value="auto">{tr('Auto (rotate languages)')}</option>
          <option value="core">{tr('Core: Telugu, Hindi, English, Marathi')}</option>
          {LANGUAGES.slice(0, 11).map((l) => (
            <option key={l.code} value={l.code}>
              {tr('Pull')}: {l.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onPullLive}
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

        <button
          type="button"
          onClick={onOpenIngestModal}
          className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] text-xs font-semibold transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span>{tr('Submit Claim')}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenPage('live_claims')}
          className={`relative inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 rounded-lg border text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 ${
            activePage === 'live_claims'
              ? 'bg-red-500/15 border-red-500/55 text-[var(--page-fg)] shadow-sm'
              : 'bg-[var(--bg-sunken)] border-red-500/35 hover:border-red-500/75 hover:bg-red-500/10 text-[var(--page-fg)]'
          }`}
          title={tr('Go to Live claims feed')}
          aria-label="Live claims"
        >
          <Bell className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-red-500 shrink-0" />
          <span>{tr('Live claims')}</span>
          {claimsCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[10px] sm:text-[10.5px] font-bold leading-none">
              {claimsCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};
