import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { LANGUAGES } from '../i18n/translations';
import { useLanguage } from '../context/LanguageContext';
import type { IncidentClaim } from '../types';

/**
 * Chip indicating the original source language in the active UI language
 * (so when English is selected, it reads "Source: Telugu" in English rather than raw Telugu script).
 */
export const LanguageBadge: React.FC<{ incident: IncidentClaim }> = ({ incident }) => {
  const { lang, tr } = useLanguage();
  const code = incident.ingestion.language;
  if (!code || code === 'en') return null;
  const entry = LANGUAGES.find((l) => l.code === code);
  const label = lang === 'en' ? entry?.label ?? code : entry?.native ?? code;
  return (
    <span
      title={tr(`Original post written in ${entry?.label ?? code}. Displayed in English by default.`)}
      className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[10px] font-semibold tracking-wide"
    >
      {tr(`Source: ${label}`)}
    </span>
  );
};

/**
 * Displays the source post translated into the active display language (English
 * by default when collapsed/expanded, or the selected target language).
 * Non-English source posts remain collapsed by default in English mode so
 * nothing non-English clutters the page unless explicitly opened.
 */
export const OriginalPost: React.FC<{ incident: IncidentClaim }> = ({ incident }) => {
  const { lang, tr } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const code = incident.ingestion.language;
  const content = incident.ingestion.content;
  if (!code || code === 'en' || !content) return null;

  const entry = LANGUAGES.find((l) => l.code === code);
  const sourceLabel = entry?.label ?? code;

  // In English default mode, keep non-English source post collapsed and translate it to English if opened.
  if (lang === 'en' && !expanded) {
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
          className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] hover:text-[#14E6B8] transition-colors cursor-pointer"
        >
          <span>View translated source excerpt ({sourceLabel} → English)</span>
          <ChevronDown className="w-3 h-3" />
        </button>
      </div>
    );
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sunken)] px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            {tr('Source post')}
          </span>
          <LanguageBadge incident={incident} />
        </div>
        {lang === 'en' && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="text-[10.5px] text-[var(--text-muted)] hover:text-[var(--page-fg)] inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Hide</span>
            <ChevronUp className="w-3 h-3" />
          </button>
        )}
      </div>
      <p className="text-xs sm:text-[13px] text-[var(--page-fg)] leading-relaxed">
        {tr(content)}
      </p>
    </div>
  );
};
