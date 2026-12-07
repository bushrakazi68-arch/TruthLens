import React from 'react';
import { LANGUAGES } from '../i18n/translations';
import type { IncidentClaim } from '../types';

/**
 * Small chip naming the language the original post was written in.
 * Renders nothing for English, so English claims look exactly as before.
 */
export const LanguageBadge: React.FC<{ incident: IncidentClaim }> = ({ incident }) => {
  const code = incident.ingestion.language;
  if (!code || code === 'en') return null;
  const native = LANGUAGES.find((l) => l.code === code)?.native ?? code;
  return (
    <span
      title={`Original post written in ${native}. The claim shown is its English translation.`}
      className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[10px] font-bold tracking-wider"
    >
      {native}
    </span>
  );
};

/**
 * The post exactly as it was published, in its own language. The claim above it
 * is the English translation the agents worked from, so showing both lets a
 * reader check that nothing was lost in translation.
 */
export const OriginalPost: React.FC<{ incident: IncidentClaim }> = ({ incident }) => {
  const code = incident.ingestion.language;
  if (!code || code === 'en' || !incident.ingestion.content) return null;
  return (
    <div className="mt-3 rounded-md border border-slate-700/70 bg-slate-900/60 px-3 py-2">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-[10px] uppercase tracking-widest text-slate-500">Original post</span>
        <LanguageBadge incident={incident} />
      </div>
      <p lang={code} className="text-sm text-slate-300 leading-relaxed">
        {incident.ingestion.content}
      </p>
    </div>
  );
};
