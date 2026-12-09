import React, { useState } from 'react';
import {
  LayoutGrid,
  FileText,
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
} from 'lucide-react';
import { MainAppPage } from '../types';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { LANGUAGES } from '../i18n/translations';
import { TruthLensEyeMark } from './GlassIcons3D';

interface SidebarNavProps {
  activePage: MainAppPage;
  setPage: (page: MainAppPage) => void;
  backendOnline: boolean;
  claimsCount: number;
  evidenceCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface TopSearchHeaderProps {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  pendingReviewCount: number;
  isSyncing: boolean;
  /** Progress text shown beside the sync icon while a pull runs, e.g. "3/10". */
  pullStatus?: string;
  onPullLive: () => void;
  onOpenPage: (page: MainAppPage) => void;
  onOpenMobileNav: () => void;
  onOpenIngestModal: () => void;
}

const NAV_ITEMS: Array<{
  id: MainAppPage;
  labelKey: string;
  fallback: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', labelKey: 'nav.dashboard', fallback: 'Dashboard', icon: LayoutGrid },
  { id: 'live_claims', labelKey: 'nav.liveClaims', fallback: 'Live Claims', icon: FileText },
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
}) => {
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();
  const [showSettings, setShowSettings] = useState(false);

  const selectPage = (p: MainAppPage) => {
    setPage(p);
    onCloseMobile();
  };

  const sidebarBody = (
    <aside className="w-[235px] h-full flex flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] select-none">
      {/* Brand header */}
      <div className="h-[68px] px-5 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => selectPage('home')}
          className="flex items-center gap-2.5 cursor-pointer focus:outline-none"
          title="Return to TruthLens home"
        >
          <TruthLensEyeMark className="w-7 h-7 shrink-0" />
          <span className="text-[18px] font-bold tracking-tight text-[var(--page-fg)]">
            Truth<span className="text-[var(--accent-primary)]">Lens</span>
          </span>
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

      {/* Main 6 Workspace Tabs */}
      <nav className="flex-1 px-3 py-4 space-y-1.5 overflow-y-auto" aria-label="Workspace sections">
        {NAV_ITEMS.map((item) => {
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
        })}
      </nav>

      {/* Bottom Settings + Light/Dark Pill Switch */}
      <div className="px-4 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-3 shrink-0 relative">
        {showSettings && (
          <div className="mb-2 p-3 rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11.5px] space-y-2.5 shadow-xl">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Backend API</span>
                <span className={backendOnline ? 'text-[#14E6B8] font-medium' : 'text-amber-400 font-medium'}>
                  {backendOnline ? 'Online' : 'Offline'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Tracked Claims</span>
                <span className="font-mono-code text-[var(--page-fg)]">{claimsCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">Indexed Docs</span>
                <span className="font-mono-code text-[var(--page-fg)]">{evidenceCount}</span>
              </div>
            </div>

            <div className="flex items-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-0.5">
              {LANGUAGES.map((l) => (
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
            <span>Settings</span>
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
      <div className="hidden lg:block shrink-0 sticky top-0 h-screen">{sidebarBody}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{sidebarBody}</div>
        </div>
      )}
    </>
  );
};

export const TopSearchHeader: React.FC<TopSearchHeaderProps> = ({
  searchQuery,
  setSearchQuery,
  pendingReviewCount,
  isSyncing,
  pullStatus,
  onPullLive,
  onOpenPage,
  onOpenMobileNav,
  onOpenIngestModal,
}) => {
  return (
    <header className="sticky top-0 z-30 h-[68px] w-full bg-[var(--bg-sidebar)]/90 backdrop-blur-md border-b border-[var(--border-subtle)] px-4 sm:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="lg:hidden p-2 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer"
          aria-label="Open navigation menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Global Search Filter Bar */}
        <div className="relative w-full max-w-[540px]">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search claims, sources or keywords..."
            className="w-full h-10 pl-10 pr-8 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] focus:border-[#14E6B8]/55 focus:outline-none text-[13px] text-[var(--page-fg)] placeholder:text-[var(--text-muted)] transition-colors"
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
      </div>

      {/* Minimal High-Signal Header Controls (Sync + Submit Claim + Notification Queue) */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onPullLive}
          disabled={isSyncing}
          className="inline-flex items-center gap-1.5 p-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[#14E6B8] transition-colors cursor-pointer disabled:opacity-55"
          title="Fetch fresh posts from NewsAPI, YouTube and RSS, then run the pipeline"
          aria-label="Pull live claims"
        >
          <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[#14E6B8]' : ''}`} />
          {isSyncing && pullStatus ? (
            <span className="max-w-[130px] truncate text-[11px] font-mono-code text-[#14E6B8]">{pullStatus}</span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={onOpenIngestModal}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] text-xs font-semibold transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Submit Claim</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenPage('evidence_review')}
          className="relative p-2 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--page-fg)] transition-colors cursor-pointer"
          title={
            pendingReviewCount > 0
              ? `${pendingReviewCount} claims awaiting review`
              : 'Evidence review queue'
          }
          aria-label="Review queue notifications"
        >
          <Bell className="w-4 h-4" />
          {pendingReviewCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#14E6B8] text-[#04211A] text-[10px] font-bold flex items-center justify-center">
              {pendingReviewCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};
