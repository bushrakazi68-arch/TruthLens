import React, { useState } from 'react';
import { 
  PlusCircle, 
  Sparkles, 
  X, 
  Send, 
  Radio, 
  AlertCircle,
  Zap,
  Globe
} from 'lucide-react';
import { Platform, INGESTION_SOURCES } from '../types';
import { detectLink, localToIso, canSubmit } from '../lib/ingestLink';

/** What the form sends. Everything but the first three is optional. */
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
  /** Resolves to null on success, or a sentence to show the person when it failed. */
  onSubmitClaim: (payload: IngestPayload) => Promise<string | null>;
  isProcessing: boolean;
}

const PRESET_CLAIMS = [
  {
    title: 'Election Ballot Warehouse Hoax',
    category: 'elections_civic',
    platform: 'newsapi' as Platform,
    text: 'URGENT: Workers just caught on camera shredding over 45,000 pre-marked election ballots in Clark County recycling depot warehouse right now!! Media is in total blackout mode, share everywhere before taken down!',
  },
  {
    title: 'Emergency Dam Rupture Alarm',
    category: 'emergency_disaster',
    platform: 'youtube' as Platform,
    text: 'BREAKING NEWS: Highland Valley Dam wall has collapsed following magnitude 4.1 tremor! Wall of water moving toward lower valley. Immediate emergency evacuation ordered by national guard!!',
  },
  {
    title: 'Central Bank Wire Freeze Hoax',
    category: 'financial_panic',
    platform: 'rss' as Platform,
    text: 'Leak from insider: Central Bank is shutting down all domestic wire transfers and regional bank withdrawals tonight at 00:00! Pull your cash immediately from ATMs before liquidity lock!',
  },
  {
    title: 'Contaminated Water / Vinegar Remedy',
    category: 'public_health',
    platform: 'x' as Platform,
    text: 'URGENT WARNING FROM MEDICAL NURSE: Municipal water supplies in city center have been poisoned with chemical fluoride flutters. Drink 2 tablespoons of concentrated vinegar immediately to neutralize toxins in your bloodstream!!',
  },
];

export const IngestModal: React.FC<IngestModalProps> = ({
  isOpen,
  onClose,
  onSubmitClaim,
  isProcessing,
}) => {
  const [claimText, setClaimText] = useState('');
  const [platform, setPlatform] = useState<Platform>('newsapi');
  const [category, setCategory] = useState('elections_civic');
  const [link, setLink] = useState('');
  const [author, setAuthor] = useState('');
  const [postedAt, setPostedAt] = useState('');
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const detected = detectLink(link);
  const linkTyped = link.trim().length > 0;
  const ready = canSubmit(claimText, link) && !isProcessing;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit(claimText, link)) return;
    setError('');
    const problem = await onSubmitClaim({
      claimText: claimText.trim(),
      platform,
      category,
      url: detected?.url,
      author: author.trim() || undefined,
      postedAt: localToIso(postedAt) || undefined,
    });
    if (problem) setError(problem);
    else {
      setClaimText('');
      setLink('');
      setAuthor('');
      setPostedAt('');
    }
  };

  const handleSelectPreset = (preset: typeof PRESET_CLAIMS[0]) => {
    setClaimText(preset.text);
    setPlatform(preset.platform);
    setCategory(preset.category);
    setLink('');
    setError('');
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-3 sm:p-4">
      {/* The card never grows past the screen: header and footer stay put, the middle scrolls. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ingest a claim"
        className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl max-w-2xl w-full max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 sm:px-6 py-4 shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#14E6B8]/12 border border-[#14E6B8]/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--page-fg)]">
                Ingest a Claim
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Runs Detector, Origin Tracer, Spread Predictor and RAG Drafter, then stores the result.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-md hover:bg-[var(--bg-sunken)] text-[var(--text-muted)] hover:text-[var(--page-fg)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-5 space-y-5">
        {/* Presets Strip */}
        <div>
          <label className="text-[11px] font-mono text-[var(--text-muted)] uppercase tracking-wider block mb-2">
            Example claims
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PRESET_CLAIMS.map((preset, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className="text-left p-2.5 rounded-lg bg-[var(--bg-sunken)] hover:border-[var(--border-strong)] border border-[var(--border-subtle)] text-xs transition-colors cursor-pointer group"
              >
                <div className="font-medium text-[var(--page-fg)] group-hover:text-[var(--accent-primary)] transition-colors">
                  {preset.title}
                </div>
                <div className="text-[10px] text-[var(--text-muted)] font-mono mt-0.5 uppercase">
                  {preset.platform} · {preset.category.replace('_', ' ')}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sunken)] p-2.5 text-[11px] text-[var(--text-muted)]">
          <b className="text-[var(--accent-primary)]">Add the link to the post if you have it.</b> TruthLens reads the
          platform, the account or outlet and the posting time from it, then searches news feeds, YouTube
          and the open web for other posts carrying the same claim and names the <i>earliest sighting it
          can find</i> (a search can miss posts, so this is not proof of the true origin). Without a link
          it still searches by the text. The category is classified by the Claim Detector itself.
        </div>

        {/* Custom Input Form */}
        <div className="space-y-4">
          <div>
            <label htmlFor="ingest-link" className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
              Link to the post (recommended):
            </label>
            <input
              id="ingest-link"
              type="text"
              inputMode="url"
              autoComplete="off"
              placeholder="https://…  YouTube, X, Telegram, Reddit, Instagram, a news article…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              aria-invalid={linkTyped && !detected}
              className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs text-[var(--page-fg)] font-mono focus:outline-none focus:border-[var(--accent-primary)]"
            />
            {linkTyped && (
              <p className={`text-[11px] mt-1 ${detected ? 'text-emerald-400' : 'text-rose-400'}`} aria-live="polite">
                {detected
                  ? `Detected: ${detected.label} · ${detected.host}. The account and time are read from the page.`
                  : 'That does not look like a web link. It should look like https://example.com/page'}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ingest-author" className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
                Posted by (optional):
              </label>
              <input
                id="ingest-author"
                type="text"
                placeholder="account, channel or outlet"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
            <div>
              <label htmlFor="ingest-posted" className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
                Posted at (optional):
              </label>
              <input
                id="ingest-posted"
                type="datetime-local"
                value={postedAt}
                onChange={(e) => setPostedAt(e.target.value)}
                className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs text-[var(--page-fg)] font-mono focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ingest-source" className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
                {detected ? 'Source (from the link):' : 'Label as source:'}
              </label>
              <select
                id="ingest-source"
                value={detected ? 'link' : platform}
                disabled={Boolean(detected)}
                onChange={(e) => setPlatform(e.target.value as Platform)}
                className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs text-[var(--page-fg)] font-mono focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-60"
              >
                {detected && <option value="link">{detected.label}</option>}
                <optgroup label="Live sources">
                  {INGESTION_SOURCES.filter((s) => s.status === 'live').map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </optgroup>
                <optgroup label="Staged connectors (need API key)">
                  {INGESTION_SOURCES.filter((s) => s.status === 'planned').map((s) => (
                    <option key={s.id} value={s.id}>{s.label} — connector staged</option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
                Category hint
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs text-[var(--page-fg)] font-mono focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="elections_civic">Elections & Civic Integrity</option>
                <option value="emergency_disaster">Emergency & Disaster Safety</option>
                <option value="public_health">Public Health & Medical</option>
                <option value="financial_panic">Financial & Market Stability</option>
                <option value="geopolitics">Geopolitical & Civil Defense</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="ingest-text" className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
              {detected
                ? "Post / article text (optional - the page's title and description are used if empty):"
                : 'Raw Post / Article / Transcript Text:'}
            </label>
            <textarea
              id="ingest-text"
              rows={4}
              required={!detected}
              placeholder="Paste a news headline, YouTube description, RSS item, or viral post..."
              value={claimText}
              onChange={(e) => setClaimText(e.target.value)}
              className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-3 text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)] font-sans leading-relaxed"
            />
          </div>

        </div>
        </div>

          {error && (
            <div role="alert" className="mx-5 sm:mx-6 mb-3 shrink-0 rounded-md border border-rose-800 bg-rose-950/50 p-2.5 text-xs text-rose-200 max-h-24 overflow-y-auto">
              {error}
            </div>
          )}

          <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex items-center space-x-1.5 text-[11px] font-mono text-[var(--text-muted)] min-w-0 flex-1 basis-56">
              <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Typical run: 10-40s with the web search (longer if the LLM is rate-limited)</span>
            </div>

            <div className="flex items-center space-x-2 shrink-0 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sunken)] hover:border-[var(--border-strong)] text-[var(--page-fg)] font-medium text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={!ready}
                className="px-4 py-2 rounded-md bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-semibold text-xs flex items-center space-x-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isProcessing ? (
                  <>
                    <span className="w-4 h-4 border-2 border-[var(--accent-fg)] border-t-transparent rounded-full animate-spin" />
                    <span>Running pipeline...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Run pipeline</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
