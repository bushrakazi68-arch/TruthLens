import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, ShieldQuestion, Loader2 } from 'lucide-react';

type ChainStatus = 'intact' | 'broken' | 'not_chained';

interface ChainResult {
  status: ChainStatus;
  verified: boolean;
  events_total: number;
  events_chained: number;
  events_unchained_legacy: number;
  broken_at_seq: number | null;
  reason: string | null;
  tip_hash: string | null;
}

/**
 * Integrity badge for a claim's audit trail.
 *
 * Every audit event carries the SHA-256 of its own contents plus the hash of
 * the previous event on the same claim, so editing any stored event breaks
 * every event after it. This asks the backend to recompute that chain and
 * reports the result verbatim — including the "nothing is chained yet" case,
 * which is deliberately NOT shown as a pass.
 */
export const AuditChainBadge: React.FC<{ claimId: string }> = ({ claimId }) => {
  const [data, setData] = useState<ChainResult | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    fetch(`/api/claims/${encodeURIComponent(claimId)}/verify-chain`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: ChainResult) => {
        if (!cancelled) {
          setData(d);
          setPhase('ready');
        }
      })
      .catch(() => {
        if (!cancelled) setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [claimId]);

  if (phase === 'loading') {
    return (
      <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-code text-[var(--text-muted)]">
        <Loader2 className="w-3 h-3 animate-spin" />
        <span>Verifying audit chain...</span>
      </div>
    );
  }

  if (phase === 'error' || !data) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sunken)] text-[11px] font-mono-code text-[var(--text-muted)]">
        <ShieldQuestion className="w-3.5 h-3.5" />
        <span>Audit chain unavailable</span>
      </div>
    );
  }

  const tone = {
    intact: {
      Icon: ShieldCheck,
      ring: 'border-[#14E6B8]/40 bg-[#14E6B8]/10',
      text: 'text-[#14E6B8]',
      label: 'Audit Verified',
    },
    broken: {
      Icon: ShieldAlert,
      ring: 'border-rose-500/50 bg-rose-500/10',
      text: 'text-rose-400',
      label: 'Audit BROKEN',
    },
    not_chained: {
      Icon: ShieldQuestion,
      ring: 'border-[var(--border-subtle)] bg-[var(--bg-sunken)]',
      text: 'text-[var(--text-muted)]',
      label: 'Not chained',
    },
  }[data.status];

  const { Icon } = tone;

  return (
    <div className={`inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border px-3 py-1.5 ${tone.ring}`}>
      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${tone.text}`}>
        <Icon className="w-3.5 h-3.5" />
        {tone.label}
      </span>

      {data.status === 'intact' && (
        <span className="text-[11px] font-mono-code text-[var(--text-muted)]">
          {data.events_chained} events · {data.tip_hash?.slice(0, 12)}…
        </span>
      )}

      {data.status === 'broken' && (
        <span className="text-[11px] font-mono-code text-rose-300">
          #{data.broken_at_seq}: {data.reason}
        </span>
      )}
    </div>
  );
};
