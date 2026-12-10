import React from 'react';
import { Mic, Search, Database, Volume2, AlertTriangle, Loader2 } from 'lucide-react';
import type { VoiceAssistantState } from '../../services/voice/VoiceSessionManager';

interface VoiceOrbProps {
  state: VoiceAssistantState;
  inputLevel: number;
  outputLevel: number;
  muted: boolean;
  onTap?: () => void;
}

const STATE_META: Record<
  VoiceAssistantState,
  { label: string; ringColor: string; glowColor: string; badgeBg: string }
> = {
  IDLE: {
    label: 'Ready',
    ringColor: 'var(--border-strong)',
    glowColor: 'rgba(20, 230, 184, 0.16)',
    badgeBg: 'var(--bg-surface)',
  },
  CONNECTING: {
    label: 'Connecting to Gemini Live…',
    ringColor: '#38BDF8',
    glowColor: 'rgba(56, 189, 248, 0.25)',
    badgeBg: 'rgba(56, 189, 248, 0.12)',
  },
  LISTENING: {
    label: 'Listening',
    ringColor: 'var(--accent-primary)',
    glowColor: 'rgba(20, 230, 184, 0.34)',
    badgeBg: 'var(--accent-tint)',
  },
  PROCESSING_REQUEST: {
    label: 'Understanding request…',
    ringColor: '#38BDF8',
    glowColor: 'rgba(56, 189, 248, 0.28)',
    badgeBg: 'rgba(56, 189, 248, 0.12)',
  },
  FETCHING_ANALYTICS: {
    label: 'Querying TruthLens analytics…',
    ringColor: '#22D3EE',
    glowColor: 'rgba(34, 211, 238, 0.32)',
    badgeBg: 'rgba(34, 211, 238, 0.12)',
  },
  INVESTIGATING: {
    label: 'Running TruthLens investigation…',
    ringColor: '#F59E0B',
    glowColor: 'rgba(245, 158, 11, 0.28)',
    badgeBg: 'rgba(245, 158, 11, 0.12)',
  },
  GENERATING_CONCLUSION: {
    label: 'Preparing concise conclusion…',
    ringColor: 'var(--accent-primary)',
    glowColor: 'rgba(20, 230, 184, 0.30)',
    badgeBg: 'var(--accent-tint)',
  },
  SPEAKING: {
    label: 'Speaking conclusion',
    ringColor: 'var(--accent-primary)',
    glowColor: 'rgba(20, 230, 184, 0.44)',
    badgeBg: 'var(--accent-tint)',
  },
  WAITING_FOR_FOLLOWUP: {
    label: 'Waiting for follow-up',
    ringColor: 'var(--border-strong)',
    glowColor: 'rgba(20, 230, 184, 0.18)',
    badgeBg: 'var(--bg-surface)',
  },
  ERROR: {
    label: 'Attention needed',
    ringColor: '#EF4444',
    glowColor: 'rgba(239, 68, 68, 0.28)',
    badgeBg: 'rgba(239, 68, 68, 0.12)',
  },
  DISCONNECTED: {
    label: 'Disconnected',
    ringColor: 'var(--border-subtle)',
    glowColor: 'rgba(148, 163, 184, 0.12)',
    badgeBg: 'var(--bg-surface)',
  },
};

export const VoiceOrb: React.FC<VoiceOrbProps> = ({
  state,
  inputLevel,
  outputLevel,
  muted,
  onTap,
}) => {
  const meta = STATE_META[state];
  const energy = state === 'SPEAKING' ? outputLevel : state === 'LISTENING' && !muted ? inputLevel : 0;
  const scale = 1 + Math.min(0.22, energy * 0.24);
  const outerScale = 1.18 + Math.min(0.32, energy * 0.36);

  const renderIcon = () => {
    switch (state) {
      case 'CONNECTING':
      case 'PROCESSING_REQUEST':
      case 'GENERATING_CONCLUSION':
        return <Loader2 className="w-8 h-8 animate-spin text-[var(--accent-primary)]" />;
      case 'FETCHING_ANALYTICS':
        return <Database className="w-8 h-8 text-cyan-400 animate-pulse" />;
      case 'INVESTIGATING':
        return <Search className="w-8 h-8 text-amber-400 animate-pulse" />;
      case 'SPEAKING':
        return <Volume2 className="w-8 h-8 text-[var(--accent-primary)]" />;
      case 'ERROR':
        return <AlertTriangle className="w-8 h-8 text-rose-400" />;
      default:
        return (
          <Mic
            className={`w-8 h-8 transition-colors ${
              muted ? 'text-[var(--text-muted)]' : 'text-[var(--accent-primary)]'
            }`}
          />
        );
    }
  };

  return (
    <div className="flex flex-col items-center gap-4 select-none">
      <button
        type="button"
        onClick={onTap}
        aria-label={state === 'SPEAKING' ? 'Interrupt assistant response' : meta.label}
        className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-full flex items-center justify-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
      >
        {/* Ambient energy halo */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full transition-transform duration-100 ease-out pointer-events-none"
          style={{
            transform: `scale(${outerScale})`,
            background: `radial-gradient(circle, ${meta.glowColor} 0%, transparent 70%)`,
          }}
        />

        {/* Rotating hairline orbital ring during active analysis */}
        {(state === 'FETCHING_ANALYTICS' ||
          state === 'INVESTIGATING' ||
          state === 'CONNECTING' ||
          state === 'PROCESSING_REQUEST') && (
          <span
            aria-hidden="true"
            className="absolute inset-2 rounded-full border border-dashed animate-spin pointer-events-none"
            style={{
              borderColor: meta.ringColor,
              animationDuration: state === 'INVESTIGATING' ? '4s' : '6s',
            }}
          />
        )}

        {/* Primary orb body */}
        <span
          className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-full flex items-center justify-center border transition-transform duration-75 ease-out"
          style={{
            transform: `scale(${scale})`,
            background: 'var(--bg-surface)',
            borderColor: meta.ringColor,
            boxShadow: `0 0 36px -6px ${meta.glowColor}, inset 0 1px 0 rgba(255,255,255,0.08)`,
          }}
        >
          {renderIcon()}
        </span>
      </button>

      <div
        className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs font-medium tracking-tight"
        style={{
          background: meta.badgeBg,
          borderColor: meta.ringColor,
          color: 'var(--page-fg)',
        }}
      >
        <span
          className={`w-2 h-2 rounded-full ${
            state === 'LISTENING' || state === 'SPEAKING' ? 'animate-pulse' : ''
          }`}
          style={{ backgroundColor: meta.ringColor }}
        />
        <span>{muted && state === 'LISTENING' ? 'Microphone muted' : meta.label}</span>
      </div>
    </div>
  );
};
