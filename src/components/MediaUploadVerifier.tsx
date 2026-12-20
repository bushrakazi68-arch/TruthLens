import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import type { IncidentClaim, MainAppPage } from '../types';
import {
  ACCEPTED_UPLOAD_TYPES,
  MAX_UPLOAD_MB,
  type MediaVerificationResponse,
  verifyMediaUpload,
} from '../services/uploadVerifier';
import type { VoiceAnalyticsEvidence } from '../services/voice/VoiceSessionManager';
import { DetailedAnalyticsPanel } from './voice/DetailedAnalyticsPanel';
import { useLanguage } from '../context/LanguageContext';
import { triggerAlertCue } from '../lib/alertCue';

interface MediaUploadVerifierProps {
  compact?: boolean;
  onResult?: (res: MediaVerificationResponse, incident?: IncidentClaim | null) => void;
  onInspectIncident?: (claimId: string, page: MainAppPage) => void;
}

function fileIconFor(file: File) {
  const t = (file.type || '').toLowerCase();
  const n = file.name.toLowerCase();
  if (t.startsWith('image/')) return <ImageIcon className="w-5 h-5 text-[var(--accent-primary)]" />;
  if (t.startsWith('video/')) return <Film className="w-5 h-5 text-cyan-700 dark:text-cyan-400" />;
  if (t.startsWith('audio/')) return <FileAudio className="w-5 h-5 text-amber-700 dark:text-amber-400" />;
  if (n.endsWith('.csv') || n.endsWith('.tsv')) return <FileSpreadsheet className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />;
  return <FileText className="w-5 h-5 text-[var(--accent-primary)]" />;
}

export const MediaUploadVerifier: React.FC<MediaUploadVerifierProps> = ({
  compact = false,
  onResult,
  onInspectIncident,
}) => {
  const { tr } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MediaVerificationResponse | null>(null);

  const handlePickFile = (f?: File | null) => {
    if (!f) return;
    setError(null);
    setFile(f);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) handlePickFile(dropped);
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyStage) return;
    setError(null);
    setResult(null);
    setBusyStage(
      file
        ? 'Reading your file and checking for signs of editing or AI generation…'
        : 'Opening the link and reading its contents…',
    );
    const timer = window.setTimeout(() => {
      setBusyStage('Checking the claim against TruthLens sources and fact-checks…');
    }, 1800);

    try {
      const res = await verifyMediaUpload({
        file,
        url,
        note,
        source: compact ? 'voice_upload' : 'upload',
      });
      setResult(res);
      triggerAlertCue({
        dedupKey: `upload:${res.claim_id || res.extraction?.claim_to_verify || Date.now()}`,
        level:
          res.verdict === 'verified_factual_or_benign'
            ? 'official'
            : res.verdict === 'review_required'
            ? 'critical'
            : 'high',
        cueKind:
          res.verdict === 'verified_factual_or_benign'
            ? 'upload_factual'
            : res.extraction?.authenticity_status === 'ai_generated_or_manipulated'
            ? 'upload_ai'
            : 'upload_flagged',
      });
      onResult?.(res, res.incident ?? null);
    } catch (err: any) {
      setError(err?.message || 'We could not check that upload right now. Please try again.');
    } finally {
      window.clearTimeout(timer);
      setBusyStage(null);
    }
  };

  const evidenceObj = useMemo<VoiceAnalyticsEvidence | null>(() => {
    if (!result?.voice_evidence) return null;
    return {
      id: `upload-${Date.now()}`,
      toolName: 'investigate_claim_text',
      arguments: {
        claim_text: result.extraction?.claim_to_verify || result.extraction?.filename || 'Uploaded content',
      },
      result: result.voice_evidence,
      receivedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };
  }, [result]);

  const verdictTone = result
    ? result.verdict === 'verified_factual_or_benign'
      ? 'border-emerald-500/45 border-l-4 border-l-emerald-500 bg-emerald-500/10'
      : result.verdict === 'review_required'
      ? 'border-rose-500/45 border-l-4 border-l-rose-500 bg-rose-500/10'
      : 'border-amber-500/45 border-l-4 border-l-amber-500 bg-amber-500/10'
    : '';

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleAnalyze}
        className={`premium-card ${compact ? 'p-4' : 'p-5 sm:p-6'} space-y-4`}
      >
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingOver(true);
          }}
          onDragLeave={() => setIsDraggingOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`rounded-xl border-2 border-dashed p-5 text-center transition-all cursor-pointer ${
            isDraggingOver
              ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-sunken)] hover:border-[var(--accent-border)]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_UPLOAD_TYPES}
            className="hidden"
            onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
          />

          {file ? (
            <div className="flex items-center justify-between gap-3 text-left">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                  {fileIconFor(file)}
                </span>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-[var(--page-fg)] truncate">
                    {file.name}
                  </div>
                  <div className="text-[11px] font-mono-code text-[var(--text-muted)]">
                    {(file.size / 1024).toFixed(1)} KB · {file.type || 'document/media'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                aria-label="Remove selected file"
                className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-2 py-1">
              <UploadCloud className="w-8 h-8 mx-auto text-[var(--accent-primary)]" />
              <div className="text-xs sm:text-sm font-semibold text-[var(--page-fg)]">
                {tr('Drop a file here, or click to choose one')}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {tr(`Photos, videos, audio clips, PDFs, Word docs, spreadsheets, or text files up to ${MAX_UPLOAD_MB} MB`)}
              </div>
            </div>
          )}
        </div>

        {/* Link + Context inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              <Link2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{tr('Where did you find it? (optional)')}</span>
            </span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Paste a link to the post, video, or article"
              className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{tr('What should we check? (optional)')}</span>
            </span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Did an official agency actually share this notice?"
              className="w-full h-10 px-3 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-xs text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-[11px] text-[var(--text-muted)]">
            {tr('Reads text, speech, and visuals first, then checks the claim against TruthLens sources.')}
          </div>
          <button
            type="submit"
            disabled={Boolean(busyStage) || (!file && !url.trim() && !note.trim())}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busyStage ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>{busyStage ? tr('Checking…') : tr('Check This Content')}</span>
          </button>
        </div>

        {busyStage && (
          <div className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-tint)] px-3.5 py-2.5 text-xs text-[var(--page-fg)] flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)] shrink-0" />
            <span>{tr(busyStage)}</span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/45 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-300">
            {error}
          </div>
        )}
      </form>

      {/* Extraction & Pipeline Verdict Results */}
      {result && (
        <div className="space-y-4">
          {/* Verdict + AI Authenticity Summary */}
          <div className={`premium-card p-5 border ${verdictTone} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-sm font-bold text-[var(--page-fg)]">
                {result.verdict === 'verified_factual_or_benign' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                ) : result.verdict === 'review_required' ? (
                  <ShieldAlert className="w-5 h-5 text-rose-500" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-500" />
                )}
                <span>
                  {result.verdict === 'verified_factual_or_benign'
                    ? tr('Looks Factual')
                    : result.verdict === 'review_required'
                    ? tr('Likely Misleading · Needs Review')
                    : tr('Questionable Claim Flagged')}
                </span>
              </div>

              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  result.extraction.authenticity_status === 'ai_generated_or_manipulated'
                    ? 'border-rose-500/45 bg-rose-500/15 text-rose-600 dark:text-rose-300'
                    : result.extraction.authenticity_status === 'authentic'
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-[var(--text-muted)]'
                }`}
              >
                {result.extraction.authenticity_status === 'ai_generated_or_manipulated'
                  ? tr('Signs of AI or Editing')
                  : result.extraction.authenticity_status === 'authentic'
                  ? tr('Looks Unedited')
                  : tr('Editing Check Inconclusive')}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 space-y-1">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {tr('What we saw and heard')}
                </div>
                <p className="text-[var(--page-fg)] leading-relaxed">
                  {result.extraction.visual_and_audio_summary || tr('No extra visual or audio notes stood out.')}
                </p>
                {result.extraction.ai_indicators.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {result.extraction.ai_indicators.map((ind, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded bg-rose-500/12 border border-rose-500/35 text-[10.5px] text-rose-600 dark:text-rose-300"
                      >
                        {ind}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 space-y-1">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {tr('Main claim we checked')}
                </div>
                <p className="text-[var(--page-fg)] font-medium leading-relaxed">
                  “{result.extraction.claim_to_verify}”
                </p>
                {result.extraction.extracted_text && (
                  <details className="pt-1">
                    <summary className="text-[11px] text-[var(--accent-primary)] cursor-pointer font-medium">
                      {tr('Read full extracted text')}
                    </summary>
                    <pre className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap text-[11px] font-mono-code text-[var(--text-muted)] bg-[var(--bg-sunken)] p-2 rounded border border-[var(--border-subtle)]">
                      {result.extraction.extracted_text}
                    </pre>
                  </details>
                )}
              </div>
            </div>

            {result.claim_id && onInspectIncident && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onInspectIncident(result.claim_id!, 'investigation')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-xs font-semibold text-[var(--page-fg)] cursor-pointer"
                >
                  <span>{tr('Trace Origin')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onInspectIncident(result.claim_id!, 'counter_narrative')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent-tint)] border border-[var(--accent-border)] text-xs font-semibold text-[var(--accent-primary)] cursor-pointer"
                >
                  <span>{tr('View Counter-Narrative')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Full Detailed Analytics, Calculations & 2-Page PDF Export */}
          {evidenceObj && <DetailedAnalyticsPanel evidence={evidenceObj} />}
        </div>
      )}
    </div>
  );
};
