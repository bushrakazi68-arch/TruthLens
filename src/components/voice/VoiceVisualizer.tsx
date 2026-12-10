import React from 'react';
import type { VoiceAssistantState } from '../../services/voice/VoiceSessionManager';

interface VoiceVisualizerProps {
  state: VoiceAssistantState;
  inputLevel: number;
  outputLevel: number;
  muted: boolean;
}

const BAR_WEIGHTS = [0.35, 0.52, 0.72, 0.88, 1.0, 0.92, 0.76, 0.96, 1.0, 0.85, 0.68, 0.48, 0.35];

export const VoiceVisualizer: React.FC<VoiceVisualizerProps> = ({
  state,
  inputLevel,
  outputLevel,
  muted,
}) => {
  const activeLevel =
    state === 'SPEAKING'
      ? Math.max(0.18, outputLevel)
      : state === 'LISTENING' && !muted
      ? Math.max(0.08, inputLevel)
      : state === 'FETCHING_ANALYTICS' || state === 'INVESTIGATING' || state === 'GENERATING_CONCLUSION'
      ? 0.25
      : 0.04;

  const barColor =
    state === 'INVESTIGATING'
      ? '#F59E0B'
      : state === 'FETCHING_ANALYTICS'
      ? '#22D3EE'
      : state === 'ERROR'
      ? '#EF4444'
      : 'var(--accent-primary)';

  return (
    <div
      className="flex items-center justify-center gap-1.5 h-9 px-3"
      aria-hidden="true"
    >
      {BAR_WEIGHTS.map((weight, idx) => {
        const wave = Math.max(4, Math.round(6 + activeLevel * 28 * weight));
        return (
          <span
            key={idx}
            className="w-1 rounded-full transition-all duration-75"
            style={{
              height: `${wave}px`,
              backgroundColor: barColor,
              opacity: activeLevel > 0.06 ? 0.45 + weight * 0.55 : 0.25,
            }}
          />
        );
      })}
    </div>
  );
};
