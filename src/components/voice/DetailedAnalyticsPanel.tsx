import React, { useMemo, useState } from 'react';
import { Calculator, Check, Download, FileText, Info, ShieldCheck } from 'lucide-react';
import type {
  VoiceAnalyticsEvidence,
  VoiceTranscriptEntry,
} from '../../services/voice/VoiceSessionManager';
import { buildSimplifiedReport } from '../../services/voice/reportBuilder';
import { MethodologyPipelineGraph } from './MethodologyPipelineGraph';

interface DetailedAnalyticsPanelProps {
  evidence: VoiceAnalyticsEvidence;
  transcript?: VoiceTranscriptEntry[];
}

export const DetailedAnalyticsPanel: React.FC<DetailedAnalyticsPanelProps> = ({
  evidence,
  transcript = [],
}) => {
  const [downloadedName, setDownloadedName] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const report = useMemo(
    () => buildSimplifiedReport(evidence, transcript),
    [evidence, transcript],
  );

  const r = evidence.result || {};
  const primary = r.primary || r;
  const comparison = r.comparison || r.period_b;

  const handleDownloadPdf = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const { downloadAnalysisPdf } = await import('../../services/voice/pdfReportGenerator');
      const filename = await downloadAnalysisPdf(report);
      setDownloadedName(filename);
      window.setTimeout(() => setDownloadedName(null), 3500);
    } finally {
      setDownloading(false);
    }
  };

  const verdictStyle =
    report.verdictTone === 'alert'
      ? 'bg-rose-500/12 border-rose-500/40 text-rose-400'
      : report.verdictTone === 'warn'
      ? 'bg-amber-500/12 border-amber-500/40 text-amber-400'
      : 'bg-[var(--accent-tint)] border-[var(--accent-border)] text-[var(--accent-primary)]';

  return (
    <div className="rounded-xl bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-4 space-y-4 text-xs">
      {/* Header + PDF Export CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="font-semibold text-[var(--page-fg)] inline-flex items-center gap-1.5 text-[13px]">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Final Analysis &amp; Methodology Report</span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] font-mono-code">
            {report.reportId} · tool: {evidence.toolName} · fresh: {report.dataFreshness}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleDownloadPdf()}
          disabled={downloading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] font-semibold text-xs hover:opacity-95 cursor-pointer transition-opacity shadow-sm disabled:opacity-60"
        >
          {downloadedName ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
          <span>
            {downloading ? 'Preparing 2-Page PDF...' : downloadedName ? 'PDF Downloaded' : 'Download PDF Report'}
          </span>
        </button>
      </div>

      {/* Visual Backend Methodology & Pipeline Graph */}
      <MethodologyPipelineGraph stages={report.pipelineStages} />

      {/* Simplified Executive Summary */}
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--page-fg)] text-xs">
            <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>Simplified Final Conclusion</span>
          </span>
          <span className={`px-2.5 py-0.5 rounded-full border text-[10.5px] font-semibold ${verdictStyle}`}>
            {report.verdictLabel}
          </span>
        </div>
        <p className="text-xs text-[var(--page-fg)] leading-relaxed">
          {report.executiveSummary}
        </p>
      </div>

      {/* Step-by-Step Backend Calculations in Plain Language */}
      {report.calculationSteps.length > 0 && (
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--page-fg)]">
            <Calculator className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>How the Backend Calculated This (Step-by-Step)</span>
          </div>

          <div className="space-y-2">
            {report.calculationSteps.map((step) => (
              <div
                key={step.step}
                className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--page-fg)]">
                    Step {step.step}: {step.title}
                  </span>
                  <span className="font-mono-code text-[10.5px] px-2 py-0.5 rounded bg-[var(--accent-tint)] text-[var(--accent-primary)]">
                    {step.output}
                  </span>
                </div>
                <p className="text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                  {step.simpleExplanation}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-[10.5px] font-mono-code text-[var(--text-muted)]">
                  <div className="rounded bg-[var(--bg-sunken)] px-2 py-1 border border-[var(--border-subtle)]">
                    Rule: {step.formula}
                  </div>
                  <div className="rounded bg-[var(--bg-sunken)] px-2 py-1 border border-[var(--border-subtle)]">
                    Inputs: {step.inputs}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Comparison Baseline (when applicable) */}
      {comparison && (
        <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 space-y-1">
          <div className="text-[11px] font-semibold text-[var(--page-fg)]">Comparison Baseline</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {comparison.region
              ? `${comparison.region}: ${comparison.sample_size ?? 0} claims (${comparison.metrics?.flagged_high_critical ?? 0} high/critical)`
              : `Previous window (${comparison.window?.time_period ?? 'baseline'}): ${comparison.metrics?.total_claims ?? 0} claims`}
            {typeof r.delta?.claim_count_diff === 'number' &&
              ` · Delta: ${r.delta.claim_count_diff >= 0 ? '+' : ''}${r.delta.claim_count_diff}`}
            {typeof r.delta?.total_claims_diff === 'number' &&
              ` · Delta: ${r.delta.total_claims_diff >= 0 ? '+' : ''}${r.delta.total_claims_diff}`}
          </div>
        </div>
      )}

      {/* Grounding Evidence / Top Items */}
      {report.evidenceSources.length > 0 && (
        <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--page-fg)]">
            Grounding Evidence &amp; Tracked Claims ({report.evidenceSources.length})
          </div>
          <div className="space-y-1.5">
            {report.evidenceSources.slice(0, 5).map((ev, i) => (
              <div key={i} className="text-[11px] border-l-2 border-[var(--accent-primary)] pl-2.5 py-0.5">
                <div className="font-medium text-[var(--page-fg)]">{ev.title}</div>
                <div className="text-[10.5px] text-[var(--text-muted)]">{ev.meta}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Source & Limitations */}
      <div className="flex items-start gap-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2.5 text-[11px] text-[var(--text-muted)]">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
        <div className="space-y-1">
          <div>
            <strong className="text-[var(--page-fg)]">Data Source:</strong> {report.dataSource}
          </div>
          {primary.coverage_note && <div>{primary.coverage_note}</div>}
          {report.limitations.map((lim, i) => (
            <div key={i}>• {lim}</div>
          ))}
        </div>
      </div>
    </div>
  );
};
