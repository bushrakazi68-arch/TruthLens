import React from 'react';
import { useLanguage } from '../../context/LanguageContext';

export const PageHeader: React.FC<{
  kicker?: string;
  title: string;
  subtitle?: string;
  live?: boolean;
  actions?: React.ReactNode;
}> = ({ kicker, title, subtitle, live, actions }) => {
  const { t } = useLanguage();
  return (
    <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[var(--border-subtle)]">
      <div>
        {kicker && (
          <div className="font-mono text-[11px] tracking-wider uppercase text-[var(--text-muted)] mb-1.5">
            {kicker}
          </div>
        )}
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-[var(--page-fg)]">
          {title}
        </h1>
        {subtitle && <p className="text-sm text-[var(--text-muted)] mt-1.5 max-w-2xl">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-3">
        {live && (
          <span className="inline-flex items-center gap-2 text-xs font-mono text-[var(--text-muted)] px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
            {t('dash.liveMonitoring')}
          </span>
        )}
        {actions}
      </div>
    </header>
  );
};
