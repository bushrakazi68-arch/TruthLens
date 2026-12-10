import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, ArrowRight } from 'lucide-react';
import { MainAppPage } from '../types';
import { TruthLensEyeMark } from './GlassIcons3D';
import { LanguageDropdown } from './LanguageDropdown';
import { useLanguage } from '../context/LanguageContext';

interface FeedNavbarProps {
  onSelectPage: (page: MainAppPage) => void;
}

export const FeedNavbar: React.FC<FeedNavbarProps> = ({ onSelectPage }) => {
  const { tr } = useLanguage();
  const [openMenu, setOpenMenu] = useState<'product' | 'intelligence' | null>(null);
  const navRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const productItems: Array<{ label: string; desc: string; page: MainAppPage }> = [
    { label: 'Dashboard', desc: 'KPI telemetry, claim velocity & severity split', page: 'dashboard' },
    { label: 'Live Claims', desc: 'Real-time ingested signal stream & filters', page: 'live_claims' },
    { label: 'Counter Narrative', desc: 'Evidence-grounded rebuttal & review gate', page: 'counter_narrative' },
  ];

  const intelligenceItems: Array<{ label: string; desc: string; page: MainAppPage }> = [
    { label: 'Investigation', desc: 'Canonical clustering & origin graph tracing', page: 'investigation' },
    { label: 'Spread Intelligence', desc: 'SEIR propagation risk & 6h reach curves', page: 'spread_intelligence' },
    { label: 'Evidence Review', desc: 'ChromaDB verified fact-check corpus', page: 'evidence_review' },
  ];

  const scrollToSection = (id: string) => {
    setOpenMenu(null);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <header
      ref={navRef}
      className="sticky top-0 z-40 w-full border-b border-white/[0.08] bg-[#040B10]/85 backdrop-blur-md"
    >
      <div className="max-w-[1320px] mx-auto px-5 sm:px-8 h-[72px] flex items-center justify-between gap-4">
        {/* Left: Brand + Tagline */}
        <div className="flex items-center min-w-0">
          <button
            type="button"
            onClick={() => onSelectPage('home')}
            className="flex items-center gap-2.5 cursor-pointer focus:outline-none"
          >
            <TruthLensEyeMark className="w-8 h-8 shrink-0" />
            <span className="text-[19px] font-bold tracking-tight text-white">
              Truth<span className="text-[#14E6B8]">Lens</span>
            </span>
          </button>
          <span className="hidden md:inline-block h-5 w-px bg-white/15 mx-4 shrink-0" />
          <span className="hidden md:inline-block text-[13.5px] font-normal text-[#9DB3C2] truncate">
            {tr('Misinformation Intelligence Platform')}
          </span>
        </div>

        {/* Center Navigation */}
        <nav className="hidden lg:flex items-center gap-8 text-[14px] font-medium text-[#D5E2EC]">
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'product' ? null : 'product'))}
              className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer py-2"
            >
              <span>{tr('Product')}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#9DB3C2] transition-transform ${
                  openMenu === 'product' ? 'rotate-180 text-[#14E6B8]' : ''
                }`}
              />
            </button>
            {openMenu === 'product' && (
              <div className="absolute left-0 top-full mt-1.5 w-72 rounded-xl hero-glass-card p-2 shadow-2xl z-50">
                {productItems.map((item) => (
                  <button
                    key={item.page}
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onSelectPage(item.page);
                    }}
                    className="w-full text-left px-3.5 py-2.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <div className="text-[13px] font-semibold text-white">{tr(item.label)}</div>
                    <div className="text-[11.5px] text-[#8EA6B7] mt-0.5">{tr(item.desc)}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'intelligence' ? null : 'intelligence'))}
              className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer py-2"
            >
              <span>{tr('Intelligence')}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#9DB3C2] transition-transform ${
                  openMenu === 'intelligence' ? 'rotate-180 text-[#14E6B8]' : ''
                }`}
              />
            </button>
            {openMenu === 'intelligence' && (
              <div className="absolute left-0 top-full mt-1.5 w-72 rounded-xl hero-glass-card p-2 shadow-2xl z-50">
                {intelligenceItems.map((item) => (
                  <button
                    key={item.page}
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onSelectPage(item.page);
                    }}
                    className="w-full text-left px-3.5 py-2.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <div className="text-[13px] font-semibold text-white">{tr(item.label)}</div>
                    <div className="text-[11.5px] text-[#8EA6B7] mt-0.5">{tr(item.desc)}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => scrollToSection('methodology')}
            className="hover:text-white transition-colors cursor-pointer py-2"
          >
            {tr('Methodology')}
          </button>

          <button
            type="button"
            onClick={() => scrollToSection('about')}
            className="hover:text-white transition-colors cursor-pointer py-2"
          >
            {tr('About')}
          </button>
        </nav>

        {/* Right: Language Selector + Launch CTA */}
        <div className="flex items-center gap-2.5 shrink-0">
          <LanguageDropdown variant="hero" />
          <button
            type="button"
            onClick={() => onSelectPage('dashboard')}
            className="hidden sm:inline-flex px-4 py-2 rounded-lg text-[13.5px] font-medium text-[#CBD9E2] hover:text-white border border-white/15 hover:border-white/30 bg-white/[0.02] transition-colors cursor-pointer"
          >
            {tr('Sign in')}
          </button>
          <button
            type="button"
            onClick={() => onSelectPage('dashboard')}
            className="px-4.5 py-2 rounded-lg text-[13.5px] font-semibold bg-[#14E6B8] hover:bg-[#2FF3C8] text-[#04211A] inline-flex items-center gap-1.5 shadow-[0_0_24px_-6px_rgba(20,230,184,0.45)] transition-all cursor-pointer"
          >
            <span>{tr('Get started')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
