import React, { useState } from 'react';
import {
  CheckCircle2,
  Link2,
  Send,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { Platform } from '../types';
import { canSubmit, detectLink } from '../lib/ingestLink';
import { useLanguage } from '../context/LanguageContext';

export interface IngestPayload {
  claimText: string;
  platform: Platform;
  category: string;
  url?: string;
  author?: string;
  postedAt?: string;
}

interface IngestModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Resolves to null on success, or a sentence to show when it failed. */
  onSubmitClaim: (payload: IngestPayload) => Promise<string | null>;
  onOpenUpload?: () => void;
  isProcessing: boolean;
}

export const IngestModal: React.FC<IngestModalProps> = ({
  isOpen,
  onClose,
  onSubmitClaim,
  onOpenUpload,
  isProcessing,
}) => {
  const { tr } = useLanguage();
  const [claimText, setClaimText] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const detected = detectLink(link);
  const linkTyped = link.trim().length > 0;
  const ready = canSubmit(claimText, link) && !isProcessing;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit(claimText, link)) {
      setError(tr('Enter both the claim text and a valid link to continue.'));
      return;
    }
    setError('');
    const problem = await onSubmitClaim({
      claimText: claimText.trim(),
      platform: detected ? 'newsapi' : 'manual',
      category: 'other',
      url: detected?.url,
    });
    if (problem) {
      setError(problem);
    } else {
      setClaimText('');
      setLink('');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tr('Submit a claim')}
        className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl max-w-lg w-full max-h-[calc(100dvh-1.5rem)] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-primary)]/12 border border-[var(--accent-primary)]/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--page-fg)]">
                {tr('Submit a claim')}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                {tr('Enter the claim text and source link, or upload a file to check.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Close')}
            className="p-1.5 rounded-md hover:bg-[var(--bg-sunken)] text-[var(--text-muted)] hover:text-[var(--page-fg)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="ingest-text" className="block text-xs font-medium text-[var(--page-fg)]">
                {tr('Claim or post text')} <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="ingest-text"
                rows={4}
                required
                placeholder={tr('Paste a headline, quote, or post...')}
                value={claimText}
                onChange={(e) => setClaimText(e.target.value)}
                className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg p-3 text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] leading-relaxed"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ingest-link" className="block text-xs font-medium text-[var(--page-fg)]">
                {tr('Link to post or article')} <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  id="ingest-link"
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  required
                  placeholder="https://..."
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  aria-invalid={linkTyped && !detected}
                  className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg py-2.5 pl-3 pr-9 text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <Link2 className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
              {linkTyped && (
                <p
                  className={`text-xs flex items-center gap-1.5 ${
                    detected ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                  aria-live="polite"
                >
                  {detected ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{detected.label} · {detected.host}</span>
                    </>
                  ) : (
                    <span>{tr('Enter a full web link starting with https://')}</span>
                  )}
                </p>
              )}
            </div>

            {onOpenUpload && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="w-full py-2.5 px-4 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-sunken)]/70 hover:border-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/10 text-xs sm:text-sm font-medium text-[var(--page-fg)] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <UploadCloud className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span>{tr('Upload image, video, audio, or document')}</span>
                </button>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mx-5 mb-3 shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sunken)] hover:border-[var(--border-strong)] text-[var(--page-fg)] font-medium text-xs transition-colors cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={!ready}
              className="px-4 py-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-semibold text-xs inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isProcessing ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-[var(--accent-fg)] border-t-transparent rounded-full animate-spin" />
                  <span>{tr('Checking...')}</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>{tr('Check claim')}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
