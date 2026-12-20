import React from 'react';
import { ArrowLeft, Home, LogIn, ShieldAlert, User } from 'lucide-react';
import type { AuthUser, MainAppPage } from '../types';
import { TruthLensEyeMark } from '../components/GlassIcons3D';
import { LanguageDropdown } from '../components/LanguageDropdown';
import { useLanguage } from '../context/LanguageContext';
import type { ForbiddenDetails } from '../lib/forbidden';

interface ForbiddenPageProps {
  currentUser: AuthUser | null;
  details: ForbiddenDetails | null;
  allowedHomePage: MainAppPage;
  onNavigate: (page: MainAppPage) => void;
  onLogout?: () => Promise<void>;
}

export const ForbiddenPage: React.FC<ForbiddenPageProps> = ({
  currentUser,
  details,
  allowedHomePage,
  onNavigate,
  onLogout,
}) => {
  const { tr } = useLanguage();
  const activeRole = details?.role || currentUser?.role || 'Guest / Unauthenticated';
  const reasonText =
    details?.reason ||
    'You are not authorized for this role. Your current role does not have permission to open this page or call this API.';

  return (
    <div className="min-h-screen hero-atmosphere text-[var(--ln-heading)] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <TruthLensEyeMark className="w-7 h-7 transition-transform group-hover:scale-105" />
          <span className="font-semibold tracking-tight text-base">TruthLens</span>
        </button>
        <div className="flex items-center gap-3">
          <LanguageDropdown />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="hero-glass-card rounded-3xl max-w-xl w-full p-8 sm:p-10 border border-rose-500/25 shadow-2xl space-y-6 text-center">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-rose-500" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-mono font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">
              <span>HTTP 403</span>
              <span>•</span>
              <span>{tr('FORBIDDEN')}</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              {tr('You are not authorized for this role')}
            </h1>
            <p className="text-sm sm:text-base text-[var(--ln-body)] leading-relaxed max-w-md mx-auto">
              {reasonText}
            </p>
          </div>

          <div className="rounded-2xl bg-black/20 border border-white/10 p-4 text-left space-y-2.5 text-xs sm:text-sm font-mono">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[var(--ln-body)] opacity-80">{tr('Current Role')}</span>
              <span className="px-2.5 py-0.5 rounded-md bg-white/10 text-[var(--ln-heading)] font-semibold">
                {activeRole}
              </span>
            </div>
            {details?.resource && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--ln-body)] opacity-80">
                  {details.source === 'api' ? tr('Blocked API') : tr('Blocked Page')}
                </span>
                <span className="text-rose-400 truncate max-w-[65%]" title={details.resource}>
                  {details.resource}
                </span>
              </div>
            )}
            {details?.required && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--ln-body)] opacity-80">{tr('Required Access')}</span>
                <span className="text-amber-400 font-semibold">{details.required}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate(allowedHomePage)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#14E6B8] text-[#04211A] text-sm font-semibold hover:brightness-105 transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              {tr('Go to Allowed Dashboard')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm font-medium transition cursor-pointer"
            >
              <Home className="w-4 h-4" />
              {tr('Home')}
            </button>
            {currentUser ? (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm font-medium transition cursor-pointer"
              >
                <User className="w-4 h-4" />
                {tr('Profile')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('auth')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm font-medium transition cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {tr('Sign In')}
              </button>
            )}
          </div>

          {currentUser && onLogout && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void onLogout()}
                className="text-xs text-[var(--ln-body)] hover:text-[var(--ln-heading)] underline underline-offset-4 cursor-pointer"
              >
                {tr('Sign out and switch to a different role account')}
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
