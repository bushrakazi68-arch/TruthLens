import React, { useState } from 'react';
import {
  Check,
  Download,
  MessageSquare,
  PanelLeftClose,
  Pin,
  PinOff,
  Plus,
  Share2,
  Trash2,
} from 'lucide-react';
import type {
  VoiceAnalyticsEvidence,
  VoiceTranscriptEntry,
} from '../../services/voice/VoiceSessionManager';

export interface SavedVoiceChat {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  language: string;
  transcript: VoiceTranscriptEntry[];
  latestEvidence: VoiceAnalyticsEvidence | null;
  evidenceHistory: VoiceAnalyticsEvidence[];
}

const STORAGE_KEY = 'truthlens_voice_chats_v1';
const MAX_SAVED_CHATS = 60;
const MAX_SHARE_URL_LENGTH = 3600;

export function loadSavedVoiceChats(): SavedVoiceChat[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function persistVoiceChats(chats: SavedVoiceChat[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats.slice(0, MAX_SAVED_CHATS)));
  } catch {
    // Ignore quota errors cleanly
  }
}

export function deriveChatTitle(transcript: VoiceTranscriptEntry[]): string {
  const firstUser = transcript.find((e) => e.role === 'user' && e.text.trim());
  const source = firstUser?.text || transcript.find((e) => e.text.trim())?.text || 'Voice conversation';
  const cleaned = source.replace(/\s+/g, ' ').trim();
  return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildChatShareUrl(chat: SavedVoiceChat): string | null {
  try {
    const payload = {
      title: chat.title,
      language: chat.language,
      transcript: chat.transcript.slice(-24).map((t) => ({
        id: t.id,
        role: t.role,
        text: t.text,
        timestamp: t.timestamp,
        finalized: true,
      })),
    };
    const encoded = toBase64Url(JSON.stringify(payload));
    const base = `${window.location.origin}${window.location.pathname}`;
    const url = `${base}?voice_chat=${encoded}${window.location.hash || ''}`;
    return url.length <= MAX_SHARE_URL_LENGTH ? url : null;
  } catch {
    return null;
  }
}

export function parseSharedChatFromUrl(): SavedVoiceChat | null {
  try {
    const params = new URLSearchParams(window.location.search);
    let encoded = params.get('voice_chat');
    if (!encoded && window.location.hash.includes('voice_chat=')) {
      const hashQuery = window.location.hash.split('?')[1] || '';
      encoded = new URLSearchParams(hashQuery).get('voice_chat');
    }
    if (!encoded) return null;
    const decoded = JSON.parse(fromBase64Url(encoded));
    if (!Array.isArray(decoded?.transcript) || decoded.transcript.length === 0) return null;
    const now = new Date().toISOString();
    return {
      id: `shared-${Date.now()}`,
      title: typeof decoded.title === 'string' && decoded.title.trim()
        ? decoded.title.trim().slice(0, 60)
        : deriveChatTitle(decoded.transcript),
      createdAt: now,
      updatedAt: now,
      pinned: false,
      language: typeof decoded.language === 'string' ? decoded.language : 'en',
      transcript: decoded.transcript,
      latestEvidence: null,
      evidenceHistory: [],
    };
  } catch {
    return null;
  }
}

export function exportChatAsText(chat: SavedVoiceChat): void {
  const lines = [
    `TruthLens Voice Intelligence — ${chat.title}`,
    `Date: ${new Date(chat.updatedAt).toLocaleString()}`,
    `Language: ${chat.language}`,
    '----------------------------------------',
    '',
    ...chat.transcript.map((t) => `[${t.timestamp}] ${t.role.toUpperCase()}: ${t.text}`),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `truthlens-voice-${chat.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'chat'}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface VoiceHistorySidebarProps {
  open: boolean;
  onClose: () => void;
  chats: SavedVoiceChat[];
  activeChatId: string | null;
  onNewChat: () => void;
  onSelectChat: (chat: SavedVoiceChat) => void;
  onTogglePin: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
}

export const VoiceHistorySidebar: React.FC<VoiceHistorySidebarProps> = ({
  open,
  onClose,
  chats,
  activeChatId,
  onNewChat,
  onSelectChat,
  onTogglePin,
  onDeleteChat,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 2400);
  };

  const handleShare = async (chat: SavedVoiceChat, e: React.MouseEvent) => {
    e.stopPropagation();
    const shareUrl = buildChatShareUrl(chat);
    if (shareUrl && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedId(chat.id);
        showNotice('Share link copied');
        window.setTimeout(() => setCopiedId((curr) => (curr === chat.id ? null : curr)), 2000);
        return;
      } catch {
        // Fallback to text download below
      }
    }
    exportChatAsText(chat);
    showNotice('Chat exported as .txt');
  };

  const pinnedChats = chats
    .filter((c) => c.pinned)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const recentChats = chats
    .filter((c) => !c.pinned)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  const renderRow = (chat: SavedVoiceChat) => {
    const isActive = chat.id === activeChatId;
    const isCopied = copiedId === chat.id;
    return (
      <div
        key={chat.id}
        role="button"
        tabIndex={0}
        onClick={() => onSelectChat(chat)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectChat(chat);
          }
        }}
        className={`group flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
          isActive
            ? 'bg-[var(--accent-tint)] border-[var(--accent-border)] text-[var(--page-fg)]'
            : 'border-transparent hover:bg-[var(--bg-hover)] text-[var(--page-fg)]'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {chat.pinned ? (
              <Pin className="w-3 h-3 shrink-0 text-[var(--accent-primary)]" />
            ) : (
              <MessageSquare className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
            )}
            <span className="text-xs font-medium truncate">{chat.title}</span>
          </div>
          <div className="text-[10px] text-[var(--text-muted)] mt-0.5 pl-[18px] truncate">
            {formatShortTime(chat.updatedAt)} · {chat.transcript.length} msg
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(chat.id);
            }}
            aria-label={chat.pinned ? 'Unpin chat' : 'Pin chat'}
            title={chat.pinned ? 'Unpin' : 'Pin'}
            className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
          >
            {chat.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={(e) => void handleShare(chat, e)}
            aria-label="Share or export chat"
            title="Copy share link (or export)"
            className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
          >
            {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              exportChatAsText(chat);
              showNotice('Chat exported as .txt');
            }}
            aria-label="Export chat transcript"
            title="Export .txt"
            className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteChat(chat.id);
            }}
            aria-label="Delete chat"
            title="Delete"
            className="p-1 rounded hover:bg-rose-500/15 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  if (!open) return null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        aria-label="Voice chat history"
        className="fixed inset-y-0 left-0 z-40 w-72 shrink-0 flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] lg:static lg:z-auto"
      >
        <div className="h-[66px] px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-semibold text-[var(--page-fg)] tracking-tight">
            Chat History
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Hide sidebar"
            title="Hide sidebar"
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--page-fg)] cursor-pointer transition-colors"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 shrink-0">
          <button
            type="button"
            onClick={onNewChat}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-medium hover:opacity-90 cursor-pointer transition-opacity"
          >
            <Plus className="w-4 h-4" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-4">
          {chats.length === 0 ? (
            <div className="px-2 py-8 text-center text-xs text-[var(--text-muted)]">
              Your voice conversations will appear here automatically.
            </div>
          ) : (
            <>
              {pinnedChats.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-[10px] font-semibold text-[var(--text-muted)]">
                    Pinned
                  </div>
                  {pinnedChats.map(renderRow)}
                </div>
              )}

              {recentChats.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-[10px] font-semibold text-[var(--text-muted)]">
                    Recent
                  </div>
                  {recentChats.map(renderRow)}
                </div>
              )}
            </>
          )}
        </div>

        {notice && (
          <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--accent-primary)] text-center">
            {notice}
          </div>
        )}
      </aside>
    </>
  );
};
