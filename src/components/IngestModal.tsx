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

interface IngestModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmitClaim: (claimText: string, platform: Platform, category: string) => Promise<void>;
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

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimText.trim()) return;
    await onSubmitClaim(claimText.trim(), platform, category);
  };

  const handleSelectPreset = (preset: typeof PRESET_CLAIMS[0]) => {
    setClaimText(preset.text);
    setPlatform(preset.platform);
    setCategory(preset.category);
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-50 flex items-center justify-center p-4">
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl max-w-2xl w-full p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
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
            className="p-1.5 rounded-md hover:bg-[var(--bg-sunken)] text-[var(--text-muted)] hover:text-[var(--page-fg)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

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
          A hand-typed claim has no source URL, so the Origin Tracer cannot build a
          provenance chain for it — it will show <span className="font-mono text-[var(--page-fg)]">no outlet recorded</span>.
          The source label and category below are hints; the Claim Detector classifies
          the category itself from the text.
        </div>

        {/* Custom Input Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
                Label as source
              </label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as Platform)}
                className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs text-[var(--page-fg)] font-mono focus:outline-none focus:border-[var(--accent-primary)]"
              >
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
            <label className="text-[11px] font-mono text-[var(--text-muted)] block mb-1">
              Raw Post / Article / Transcript Text
            </label>
            <textarea
              rows={4}
              required
              placeholder="Paste a news headline, YouTube description, RSS item, or viral post..."
              value={claimText}
              onChange={(e) => setClaimText(e.target.value)}
              className="w-full bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-md p-3 text-xs text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)] font-sans leading-relaxed"
            />
          </div>

          <div className="pt-2 flex items-center justify-between">
            <div className="flex items-center space-x-1.5 text-[11px] font-mono text-[var(--text-muted)]">
              <Zap className="w-3.5 h-3.5 text-amber-500" />
              <span>Typical run: 2–10s (longer if rate-limited)</span>
            </div>

            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sunken)] hover:border-[var(--border-strong)] text-[var(--page-fg)] font-medium text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={isProcessing || !claimText.trim()}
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
