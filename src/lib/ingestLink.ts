/**
 * Pure helpers for the "Ingest a claim" form: what a pasted link looks like and
 * how the optional posting time is sent. No React, so it can be tested directly
 * (`npm run test:ingest`).
 */

export interface DetectedLink {
  /** Cleaned address to send ('' when the input is not a usable web link). */
  url: string;
  /** Platform id as the backend uses it: youtube, x, reddit, telegram, tiktok, facebook, instagram, whatsapp, news. */
  platform: string;
  /** Human label, e.g. "YouTube". */
  label: string;
  host: string;
}

const HOSTS: Array<[string[], string, string]> = [
  [['youtube.com', 'youtu.be', 'youtube-nocookie.com'], 'youtube', 'YouTube'],
  [['x.com', 'twitter.com', 't.co'], 'x', 'X (Twitter)'],
  [['reddit.com', 'redd.it'], 'reddit', 'Reddit'],
  [['t.me', 'telegram.me', 'telegram.org'], 'telegram', 'Telegram'],
  [['tiktok.com'], 'tiktok', 'TikTok'],
  [['facebook.com', 'fb.com', 'fb.watch'], 'facebook', 'Facebook'],
  [['instagram.com'], 'instagram', 'Instagram'],
  [['wa.me', 'whatsapp.com'], 'whatsapp', 'WhatsApp'],
];

/** Read a pasted link: tolerates a missing "https://" and surrounding spaces or quotes. */
export function detectLink(input: string): DetectedLink | null {
  const raw = (input ?? '').trim().replace(/^[<"']+|[>"']+$/g, '');
  if (!raw || /\s/.test(raw)) return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') && !host.includes(':')) return null;
  for (const [domains, platform, label] of HOSTS) {
    if (domains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return { url: withScheme, platform, label, host };
    }
  }
  return { url: withScheme, platform: 'news', label: 'Website / news', host: host.replace(/^www\./, '') };
}

/**
 * `<input type="datetime-local">` gives "2026-12-08T14:30" in the person's own
 * time zone; the backend wants an unambiguous instant. '' when empty/invalid.
 */
export function localToIso(value: string): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

/** What the form needs before it can be sent: both the claim text and a valid link. */
export function canSubmit(claimText: string, link: string): boolean {
  return Boolean((claimText ?? '').trim() && detectLink(link));
}

/** Plain-language summary of where a claim was traced to, for the confirmation toast. */
export function describeTrace(origin?: {
  patientZero?: { username?: string; firstSeenTimestamp?: string };
  timeline?: unknown[];
}): string {
  const pz = origin?.patientZero;
  const name = pz?.username && pz.username !== 'unknown' ? pz.username : '';
  const n = origin?.timeline?.length ?? 0;
  if (!name) return 'No source could be identified for it.';
  const when = pz?.firstSeenTimestamp && pz.firstSeenTimestamp !== 'unknown' ? ` at ${pz.firstSeenTimestamp}` : '';
  return n > 1
    ? `Earliest sighting found: ${name}${when} (${n} sources in all).`
    : `Only one source found: ${name}${when}.`;
}
