import React from 'react';
import { CheckCircle2, ArrowRight, MinusCircle, OctagonAlert } from 'lucide-react';
import type { PipelineStageNode } from '../../services/voice/reportBuilder';

interface MethodologyPipelineGraphProps {
  stages: PipelineStageNode[];
}

export const MethodologyPipelineGraph: React.FC<MethodologyPipelineGraphProps> = ({ stages }) => {
  if (!stages || stages.length === 0) return null;

  return (
    <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[var(--page-fg)]">
          Backend Execution &amp; Methodology Graph
        </span>
        <span className="text-[10.5px] text-[var(--text-muted)]">
          Actual stages triggered for this result
        </span>
      </div>

      <div className="flex flex-wrap items-stretch gap-2">
        {stages.map((st, idx) => {
          const isExec = st.status === 'executed';
          const isDrop = st.status === 'dropped';
          const boxStyle = isExec
            ? 'border-[var(--accent-border)] bg-[var(--accent-tint)]'
            : isDrop
            ? 'border-amber-500/45 bg-amber-500/10'
            : 'border-[var(--border-subtle)] bg-[var(--bg-sunken)] opacity-70';

          return (
            <React.Fragment key={st.id}>
              <div
                className={`flex-1 min-w-[130px] rounded-lg border px-2.5 py-2 flex flex-col justify-between gap-1 ${boxStyle}`}
              >
                <div className="flex items-center gap-1.5">
                  {isExec ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--accent-primary)]" />
                  ) : isDrop ? (
                    <OctagonAlert className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  ) : (
                    <MinusCircle className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span className="text-[11px] font-semibold text-[var(--page-fg)] truncate">
                    {st.label}
                  </span>
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)] leading-snug">
                  {st.detail}
                </div>
              </div>

              {idx < stages.length - 1 && (
                <div className="hidden sm:flex items-center text-[var(--text-muted)] shrink-0">
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
