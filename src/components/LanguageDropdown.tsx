import React from 'react';
import { ChevronDown, Languages, Loader2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { LANGUAGES, type Lang } from '../i18n/translations';

interface LanguageDropdownProps {
  variant?: 'workspace' | 'hero';
}

export const LanguageDropdown: React.FC<LanguageDropdownProps> = ({ variant = 'workspace' }) => {
  const { lang, setLang, isTranslating } = useLanguage();

  const wrapperCls =
    variant === 'hero'
      ? 'bg-[var(--ln-hover)] border-[var(--ln-line-strong)] text-[var(--ln-heading)] hover:border-[var(--accent-primary)]/60'
      : 'bg-[var(--bg-sunken)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[var(--border-strong)]';

  return (
    <div className="relative shrink-0">
      <div className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--accent-primary)]">
        {isTranslating ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Languages className="w-3.5 h-3.5" />
        )}
      </div>

      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        aria-label="Select page language"
        title="Translate page and news content"
        className={`h-10 max-w-[130px] sm:max-w-none appearance-none pl-8 pr-6 sm:pr-7 rounded-full border text-xs font-medium focus:outline-none focus:border-[var(--accent-primary)]/60 cursor-pointer transition-colors truncate ${wrapperCls}`}
      >
        {LANGUAGES.map((l) => (
          <option
            key={l.code}
            value={l.code}
            className="bg-[var(--bg-surface)] text-[var(--page-fg)]"
          >
            {l.label === l.native ? l.label : `${l.label} · ${l.native}`}
          </option>
        ))}
      </select>

      <ChevronDown
        aria-hidden="true"
        className={`w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none ${
          variant === 'hero' ? 'text-[var(--ln-body)]' : 'text-[var(--text-muted)]'
        }`}
      />
    </div>
  );
};
