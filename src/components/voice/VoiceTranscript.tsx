import React, { useEffect, useRef } from 'react';
import type { VoiceTranscriptEntry } from '../../services/voice/VoiceSessionManager';

interface VoiceTranscriptProps {
  entries: VoiceTranscriptEntry[];
  connected: boolean;
  onQuickPrompt: (prompt: string) => void;
}

const STARTER_PROMPTS = [
  'What is the current misinformation trend in India?',
  'Show me misinformation trends in Maharashtra.',
  'भारत में अभी कौन सी अफवाहें ज्यादा फैल रही हैं?',
  'महाराष्ट्रातील सध्याचा ट्रेंड काय आहे?',
  'What are the current misinformation trends globally?',
];

function formatTranscriptText(raw: string): string {
  return raw
    .replace(/\*\*/g, '')
    .replace(/([.?!])(\d+\.)\s*/g, '$1\n$2 ')
    .trim();
}

export const VoiceTranscript: React.FC<VoiceTranscriptProps> = ({
  entries,
  connected,
  onQuickPrompt,
}) => {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [entries]);

  if (entries.length === 0) {
    return (
      <div className="premium-card p-4 space-y-3">
        <p className="text-xs text-[var(--text-muted)]">
          Speak naturally in English, Hindi, Hinglish, Marathi, Telugu, or any supported language—or try a prompt below:
        </p>
        <div className="flex flex-wrap gap-2">
          {STARTER_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={!connected}
              onClick={() => onQuickPrompt(q)}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--page-fg)] text-left transition-colors cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="premium-card p-4 max-h-[260px] overflow-y-auto space-y-3">
      {entries.map((item) => {
        if (item.role === 'system') {
          return (
            <div
              key={item.id}
              className="text-[11px] text-center text-[var(--text-muted)] py-1"
            >
              {item.text}
            </div>
          );
        }

        const isUser = item.role === 'user';
        return (
          <div
            key={item.id}
            className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
          >
            <div className="text-[10.5px] text-[var(--text-muted)] mb-1 px-1">
              {isUser ? 'You' : 'TruthLens'} · {item.timestamp}
            </div>
            <div
              className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap ${
                isUser
                  ? 'bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--page-fg)]'
                  : 'bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[var(--page-fg)]'
              }`}
            >
              {formatTranscriptText(item.text)}
            </div>
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
};
