import React, { useState } from 'react';
import { Mic, MicOff, Pause, Play, PhoneOff, Send, VolumeX } from 'lucide-react';
import type { VoiceAssistantState } from '../../services/voice/VoiceSessionManager';

interface VoiceControlsProps {
  state: VoiceAssistantState;
  connected: boolean;
  muted: boolean;
  paused: boolean;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onInterrupt: () => void;
  onEnd: () => void;
  onSendText: (text: string) => void;
}

export const VoiceControls: React.FC<VoiceControlsProps> = ({
  state,
  connected,
  muted,
  paused,
  onToggleMute,
  onTogglePause,
  onInterrupt,
  onEnd,
  onSendText,
}) => {
  const [textInput, setTextInput] = useState('');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textInput.trim();
    if (!clean || !connected) return;
    onSendText(clean);
    setTextInput('');
  };

  return (
    <div className="w-full max-w-3xl mx-auto space-y-3">
      {/* Text input fallback */}
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          type="text"
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          disabled={!connected}
          placeholder={
            connected
              ? 'Type a follow-up or rumour in any language (fallback)…'
              : 'Connecting voice session…'
          }
          aria-label="Text fallback input"
          className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--page-fg)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!connected || !textInput.trim()}
          aria-label="Send message"
          className="px-3.5 py-2.5 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-fg)] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Send className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>

      {/* Primary voice action bar */}
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onToggleMute}
          disabled={!connected}
          aria-pressed={muted}
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-40 ${
            muted
              ? 'bg-amber-500/12 border-amber-500/40 text-amber-400'
              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[var(--border-strong)]'
          }`}
        >
          {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[var(--accent-primary)]" />}
          <span>{muted ? 'Unmute Mic' : 'Mute Mic'}</span>
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          disabled={!connected}
          aria-pressed={paused}
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-40 ${
            paused
              ? 'bg-cyan-500/12 border-cyan-500/40 text-cyan-400'
              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--page-fg)] hover:border-[var(--border-strong)]'
          }`}
        >
          {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          <span>{paused ? 'Resume' : 'Pause'}</span>
        </button>

        {state === 'SPEAKING' && (
          <button
            type="button"
            onClick={onInterrupt}
            className="px-4 py-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--accent-tint)] text-xs font-medium text-[var(--accent-primary)] inline-flex items-center gap-2 cursor-pointer"
          >
            <VolumeX className="w-4 h-4" />
            <span>Stop Speaking</span>
          </button>
        )}

        <button
          type="button"
          onClick={onEnd}
          className="px-4 py-2.5 rounded-xl border border-rose-500/40 bg-rose-500/12 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-2 cursor-pointer transition-colors"
        >
          <PhoneOff className="w-4 h-4" />
          <span>End Conversation</span>
        </button>
      </div>

      <p className="text-[11px] text-center text-[var(--text-muted)]">
        Audio streams directly to Gemini Live via a short-lived ephemeral token. Microphone capture stops immediately on exit.
      </p>
    </div>
  );
};
