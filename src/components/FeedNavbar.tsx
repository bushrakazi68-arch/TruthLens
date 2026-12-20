import React from 'react';
import { ArrowRight } from 'lucide-react';
import { MainAppPage } from '../types';
import { TruthLensEyeMark } from './GlassIcons3D';
import { LanguageDropdown } from './LanguageDropdown';
import { useLanguage } from '../context/LanguageContext';

interface FeedNavbarProps {
  onSelectPage: (page: MainAppPage) => void;
  brandRef?: React.RefObject<HTMLDivElement | null>;
  brandStyle?: React.CSSProperties;
  introHidden?: boolean;
}

export const FeedNavbar: React.FC<FeedNavbarProps> = ({
  onSelectPage,
  brandRef,
  brandStyle,
  introHidden = false,
}) => {
  const { tr } = useLanguage();

  return (
    <header
      className={`sticky top-0 z-40 w-full transition-[background-color,backdrop-filter] duration-[1100ms] ease-out ${
        introHidden ? 'bg-transparent backdrop-blur-none' : 'bg-[var(--ln-bar)] backdrop-blur-md'
      }`}
    >
      {/* Bottom line that fades out toward both edges */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-px transition-opacity duration-[1100ms] ${
          introHidden ? 'opacity-0' : 'opacity-100'
        }`}
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, var(--ln-line-strong) 22%, var(--ln-line-strong) 78%, transparent 100%)',
        }}
      />
      <div className="max-w-[1280px] mx-auto px-6 h-[72px] flex items-center justify-between gap-4">
        {/* Left: Brand */}
        <div className="flex items-center min-w-0">
          <div ref={brandRef} style={brandStyle} className="shrink-0 will-change-transform">
            <button
              type="button"
              onClick={() => onSelectPage('home')}
              className="flex items-center gap-2 cursor-pointer rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
            >
              <TruthLensEyeMark className="w-8 h-8 shrink-0" />
              <span className="font-display text-[20px] font-bold tracking-tight text-[var(--ln-heading)]">
                Truth<span className="text-[var(--ln-accent)]">Lens</span>
              </span>
            </button>
          </div>
        </div>

        {/* Centre: section links */}
        <nav
          aria-label="Primary"
          className={`hidden md:flex items-center gap-8 transition-opacity duration-[1100ms] ease-out ${
            introHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={() =>
              document.getElementById('methodology')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="text-[14px] font-medium text-[var(--ln-strong)] hover:text-[var(--ln-accent)] transition-colors cursor-pointer"
          >
            {tr('Methodology')}
          </button>
          <button
            type="button"
            onClick={() =>
              document.getElementById('about')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="text-[14px] font-medium text-[var(--ln-strong)] hover:text-[var(--ln-accent)] transition-colors cursor-pointer"
          >
            {tr('About us')}
          </button>
        </nav>

        {/* Right: Language Selector + Sign in + Launch CTA */}
        <div
          className={`flex items-center gap-2 sm:gap-3 shrink-0 transition-opacity duration-[1100ms] ease-out ${
            introHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <LanguageDropdown variant="hero" />
          <button
            type="button"
            onClick={() => onSelectPage('auth')}
            className="inline-flex items-center px-4 py-2.5 rounded-full text-[14px] font-medium text-[var(--ln-strong)] hover:text-[var(--ln-accent)] border border-[var(--ln-line-strong)] hover:border-[var(--ln-accent)] bg-transparent transition-colors cursor-pointer"
          >
            {tr('Sign in')}
          </button>
          <button
            type="button"
            onClick={() => onSelectPage('dashboard')}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] px-5 py-2.5 text-[14px] font-medium transition-all cursor-pointer"
          >
            <span>{tr('Get started')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
