import { AuthUser, ClaimSeverity, hasFeatureAccess } from '../types';

export type AlertSeverityLevel = 'critical' | 'high' | 'medium' | 'low' | 'official' | 'success' | 'info' | 'warning';
export type AlertMinSeverity = 'critical' | 'high' | 'all';
export type AlertVoiceLanguage = 'auto' | 'en' | 'hi' | 'te' | 'all';
export type AlertCueKind =
  | 'critical_claim'
  | 'high_claim'
  | 'breaking'
  | 'official'
  | 'pull_done'
  | 'upload_factual'
  | 'upload_ai'
  | 'upload_flagged'
  | 'enabled'
  | 'test_critical';

export type SupportedVoiceLang = 'en' | 'hi' | 'te';

export const ALERT_VOICE_PHRASES: Record<AlertCueKind, Record<SupportedVoiceLang, string>> = {
  critical_claim: {
    en: 'Critical misinformation alert. Human review required.',
    hi: 'गंभीर गलत सूचना चेतावनी। मानव समीक्षा आवश्यक है।',
    te: 'తీవ్రమైన తప్పుడు సమాచారం హెచ్చరిక. మానవ సమీక్ష అవసరం.',
  },
  high_claim: {
    en: 'High severity claim flagged for review.',
    hi: 'उच्च गंभीरता वाला दावा समीक्षा के लिए चिह्नित किया गया है।',
    te: 'అధిక తీవ్రత గల వాదన సమీక్ష కోసం గుర్తించబడింది.',
  },
  breaking: {
    en: 'Breaking investigation alert.',
    hi: 'ताज़ा जांच चेतावनी।',
    te: 'తాజా దర్యాప్తు హెచ్చరిక.',
  },
  official: {
    en: 'Official update received.',
    hi: 'आधिकारिक अपडेट प्राप्त हुआ।',
    te: 'అధికారిక నవీకరణ అందింది.',
  },
  pull_done: {
    en: 'Pull complete. {count} urgent claims need review.',
    hi: 'ताज़ा खबरें आ गईं। {count} गंभीर दावों की समीक्षा आवश्यक है।',
    te: 'తాజా వార్తలు పూర్తయ్యాయి. {count} అత్యవసర వాదనలకు సమీక్ష అవసరం.',
  },
  upload_factual: {
    en: 'Verified factual content.',
    hi: 'सत्यापित तथ्यात्मक सामग्री।',
    te: 'ధృవీకరించబడిన వాస్తవిక సమాచారం.',
  },
  upload_ai: {
    en: 'Alert. Signs of AI generation or manipulation detected.',
    hi: 'चेतावनी। एआई से बनी या छेड़छाड़ की गई सामग्री के संकेत मिले हैं।',
    te: 'హెచ్చరిక. ఏఐ ద్వారా రూపొందించిన లేదా మార్చిన సూచనలు కనిపించాయి.',
  },
  upload_flagged: {
    en: 'Alert. Questionable claim flagged for review.',
    hi: 'चेतावनी। संदिग्ध दावा समीक्षा के लिए चिह्नित किया गया है।',
    te: 'హెచ్చరిక. అనుమానాస్పద వాదన సమీక్ష కోసం గుర్తించబడింది.',
  },
  enabled: {
    en: 'Audio alerts enabled.',
    hi: 'ऑडियो अलर्ट चालू हो गए हैं।',
    te: 'ఆడియో అలర్ట్‌లు ప్రారంభమయ్యాయి.',
  },
  test_critical: {
    en: 'Test alert. Critical misinformation detected.',
    hi: 'परीक्षण चेतावनी। गंभीर गलत सूचना का पता चला।',
    te: 'పరీక్ష హెచ్చరిక. తీవ్రమైన తప్పుడు సమాచారం గుర్తించబడింది.',
  },
};

export interface AlertPreferences {
  soundEnabled: boolean;
  voiceEnabled: boolean;
  minSeverity: AlertMinSeverity;
  voiceLang: AlertVoiceLanguage;
  /** True only once the user has explicitly toggled/chosen a preference. */
  explicitlySet: boolean;
}

function readViteEnv(): Record<string, string | undefined> {
  try {
    return ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};
  } catch {
    return {};
  }
}

export const ALERT_PREFS_STORAGE_KEY = 'truthlens_alert_prefs';
export const ALERT_PREFS_EVENT = 'truthlens:alert-prefs';

function resolveDefaultCooldownMs(): number {
  const raw = readViteEnv().VITE_ALERT_COOLDOWN_MS;
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 4500;
}

export const DEFAULT_COOLDOWN_MS = resolveDefaultCooldownMs();

function resolveDefaultMinSeverity(): AlertMinSeverity {
  const raw = (readViteEnv().VITE_ALERT_MIN_SEVERITY || '').trim().toLowerCase();
  if (raw === 'critical' || raw === 'high' || raw === 'all') return raw;
  return 'high';
}

function resolveDefaultVoiceLang(): AlertVoiceLanguage {
  const raw = (readViteEnv().VITE_ALERT_VOICE_LANG || '').trim().toLowerCase();
  if (raw === 'en' || raw === 'hi' || raw === 'te' || raw === 'all' || raw === 'auto') return raw;
  return 'auto';
}

export function resolveVoiceLanguages(
  voiceLang: AlertVoiceLanguage | undefined,
  uiLang?: string,
): SupportedVoiceLang[] {
  if (voiceLang === 'all') return ['en', 'hi', 'te'];
  if (voiceLang === 'en' || voiceLang === 'hi' || voiceLang === 'te') return [voiceLang];
  const prefix = (uiLang || 'en').slice(0, 2).toLowerCase();
  if (prefix === 'hi') return ['hi'];
  if (prefix === 'te') return ['te'];
  return ['en'];
}

export function buildVoiceMessages(
  kind: AlertCueKind,
  voiceLang: AlertVoiceLanguage | undefined,
  uiLang?: string,
  count?: number,
): Array<{ text: string; lang: SupportedVoiceLang }> {
  const langs = resolveVoiceLanguages(voiceLang, uiLang);
  return langs.map((l) => {
    let text = ALERT_VOICE_PHRASES[kind][l];
    if (typeof count === 'number') {
      text = text.replace('{count}', String(count));
    }
    return { text, lang: l };
  });
}

function resolveDefaultBool(envValue: string | undefined, roleDefault: boolean): boolean {
  const v = (envValue || '').trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  return roleDefault;
}

export function isFactCheckerOrJournalist(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  if (user.is_journalist || user.professional_verified) return true;
  if (Array.isArray(user.allowed_features) && hasFeatureAccess(user, 'human_review')) return true;
  return /\b(journalist|fact[- ]?checker|reviewer|analyst|editor)\b/i.test(user.role || '');
}

export function defaultAlertPreferences(user?: AuthUser | null): AlertPreferences {
  const pro = isFactCheckerOrJournalist(user);
  const env = readViteEnv();
  return {
    soundEnabled: resolveDefaultBool(env.VITE_ALERT_SOUND_DEFAULT, pro),
    voiceEnabled: resolveDefaultBool(env.VITE_ALERT_VOICE_DEFAULT, pro),
    minSeverity: resolveDefaultMinSeverity(),
    voiceLang: resolveDefaultVoiceLang(),
    explicitlySet: false,
  };
}

export function loadAlertPreferences(
  user?: AuthUser | null,
  storage?: Pick<Storage, 'getItem'> | null,
): AlertPreferences {
  const fallback = defaultAlertPreferences(user);
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return fallback;
  try {
    const raw = store.getItem(ALERT_PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const minSev: AlertMinSeverity =
      parsed.minSeverity === 'critical' || parsed.minSeverity === 'high' || parsed.minSeverity === 'all'
        ? parsed.minSeverity
        : fallback.minSeverity;
    const voiceLang: AlertVoiceLanguage =
      parsed.voiceLang === 'auto' ||
      parsed.voiceLang === 'en' ||
      parsed.voiceLang === 'hi' ||
      parsed.voiceLang === 'te' ||
      parsed.voiceLang === 'all'
        ? parsed.voiceLang
        : fallback.voiceLang;
    return {
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : fallback.soundEnabled,
      voiceEnabled: typeof parsed.voiceEnabled === 'boolean' ? parsed.voiceEnabled : fallback.voiceEnabled,
      minSeverity: minSev,
      voiceLang,
      explicitlySet: Boolean(parsed.explicitlySet),
    };
  } catch {
    return fallback;
  }
}

export function saveAlertPreferences(
  prefs: AlertPreferences,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const next: AlertPreferences = { ...prefs, explicitlySet: true };
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  try {
    store?.setItem(ALERT_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AlertPreferences>(ALERT_PREFS_EVENT, { detail: next }));
  }
}

export function normalizeAlertLevel(level: AlertSeverityLevel | ClaimSeverity): 'critical' | 'high' | 'medium' | 'low' | 'official' {
  switch (level) {
    case 'critical':
      return 'critical';
    case 'high':
    case 'warning':
      return 'high';
    case 'official':
    case 'success':
      return 'official';
    case 'low':
      return 'low';
    default:
      return 'medium';
  }
}

export function shouldTriggerAudioCue(
  level: AlertSeverityLevel | ClaimSeverity,
  prefs: AlertPreferences,
): boolean {
  if (!prefs.soundEnabled && !prefs.voiceEnabled) return false;
  const norm = normalizeAlertLevel(level);
  if (prefs.minSeverity === 'all') return true;
  if (prefs.minSeverity === 'high') return norm === 'critical' || norm === 'high' || norm === 'official';
  return norm === 'critical';
}

export function severityRank(level: AlertSeverityLevel | ClaimSeverity): number {
  const norm = normalizeAlertLevel(level);
  if (norm === 'critical') return 4;
  if (norm === 'high') return 3;
  if (norm === 'official') return 2;
  if (norm === 'medium') return 1;
  return 0;
}

export interface AlertCueRequest {
  /** Unique key to deduplicate alerts (e.g. claim ID or notification key). */
  dedupKey?: string;
  level: AlertSeverityLevel | ClaimSeverity;
  /** Localized cue kind (speaks in English, Hindi, Telugu, or all 3 per preferences). */
  cueKind?: AlertCueKind;
  /** Optional number interpolated into `{count}` for localized phrases. */
  cueCount?: number;
  /** Short custom spoken phrase fallback (kept concise so it finishes fast). */
  voiceText?: string;
  /** Current UI language code (e.g. 'en', 'hi', 'te'). */
  lang?: string;
  /** Optional explicit override for voice language (e.g. per-language test buttons). */
  voiceLangOverride?: AlertVoiceLanguage;
  /** Bypass dedup/cooldown when explicitly testing audio from the UI. */
  force?: boolean;
}

export class AlertCueController {
  private seenKeys = new Set<string>();
  private lastPlayedAt = 0;

  canFire(req: AlertCueRequest, nowMs = Date.now(), cooldownMs = DEFAULT_COOLDOWN_MS): boolean {
    if (req.force) return true;
    if (req.dedupKey && this.seenKeys.has(req.dedupKey)) return false;
    if (this.lastPlayedAt > 0 && nowMs - this.lastPlayedAt < cooldownMs) return false;
    return true;
  }

  markFired(req: AlertCueRequest, nowMs = Date.now()): void {
    if (req.dedupKey) {
      this.seenKeys.add(req.dedupKey);
      if (this.seenKeys.size > 500) {
        const first = this.seenKeys.values().next().value;
        if (first) this.seenKeys.delete(first);
      }
    }
    this.lastPlayedAt = nowMs;
  }

  hasSeen(key: string): boolean {
    return this.seenKeys.has(key);
  }

  seedSeen(keys: Iterable<string>): void {
    for (const k of keys) {
      if (k) this.seenKeys.add(k);
    }
  }

  reset(): void {
    this.seenKeys.clear();
    this.lastPlayedAt = 0;
  }
}

const controller = new AlertCueController();
let audioCtx: AudioContext | null = null;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

/** Call on a user click (e.g., enabling sound) so browsers unlock Web Audio & SpeechSynthesis. */
export function unlockAlertAudio(): boolean {
  const ctx = ensureAudioContext();
  return Boolean(ctx);
}

interface ToneStep {
  freq: number;
  startOffsetS: number;
  durationS: number;
  type: OscillatorType;
  gain: number;
}

function tonePatternFor(norm: ReturnType<typeof normalizeAlertLevel>): ToneStep[] {
  if (norm === 'critical') {
    // Urgent triple-pulse buzzer
    return [
      { freq: 880, startOffsetS: 0.0, durationS: 0.14, type: 'sawtooth', gain: 0.12 },
      { freq: 880, startOffsetS: 0.2, durationS: 0.14, type: 'sawtooth', gain: 0.12 },
      { freq: 1046, startOffsetS: 0.4, durationS: 0.22, type: 'sawtooth', gain: 0.14 },
    ];
  }
  if (norm === 'high') {
    // Double sharp warning beep
    return [
      { freq: 720, startOffsetS: 0.0, durationS: 0.13, type: 'triangle', gain: 0.14 },
      { freq: 840, startOffsetS: 0.18, durationS: 0.15, type: 'triangle', gain: 0.14 },
    ];
  }
  if (norm === 'official') {
    // Soft two-note confirmation chime
    return [
      { freq: 523.25, startOffsetS: 0.0, durationS: 0.12, type: 'sine', gain: 0.11 },
      { freq: 659.25, startOffsetS: 0.13, durationS: 0.2, type: 'sine', gain: 0.11 },
    ];
  }
  // Low / medium subtle ping
  return [{ freq: 587.33, startOffsetS: 0.0, durationS: 0.11, type: 'sine', gain: 0.08 }];
}

export function playBuzzerTone(level: AlertSeverityLevel | ClaimSeverity): boolean {
  const ctx = ensureAudioContext();
  if (!ctx) return false;
  try {
    const now = ctx.currentTime;
    const steps = tonePatternFor(normalizeAlertLevel(level));
    for (const s of steps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = s.type;
      osc.frequency.setValueAtTime(s.freq, now + s.startOffsetS);
      gain.gain.setValueAtTime(0.0001, now + s.startOffsetS);
      gain.gain.exponentialRampToValueAtTime(s.gain, now + s.startOffsetS + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + s.startOffsetS + s.durationS);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + s.startOffsetS);
      osc.stop(now + s.startOffsetS + s.durationS + 0.03);
    }
    return true;
  } catch {
    return false;
  }
}

const VOICE_LOCALE_TAG: Record<SupportedVoiceLang, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  te: 'te-IN',
};

export function speakVoiceSequence(items: Array<{ text: string; lang: string }>): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || items.length === 0) return false;
  try {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }
    const voices = synth.getVoices?.() || [];
    for (const item of items) {
      if (!item.text.trim()) continue;
      const utter = new SpeechSynthesisUtterance(item.text.trim().slice(0, 180));
      utter.rate = 1.02;
      utter.pitch = 1.0;
      utter.volume = 0.92;
      const targetPrefix = (item.lang || 'en').slice(0, 2).toLowerCase() as SupportedVoiceLang;
      const match =
        voices.find((v) => v.lang?.toLowerCase() === (VOICE_LOCALE_TAG[targetPrefix] || '').toLowerCase()) ||
        voices.find((v) => v.lang?.toLowerCase().startsWith(targetPrefix));
      if (match) {
        utter.voice = match;
        utter.lang = match.lang;
      } else {
        utter.lang = VOICE_LOCALE_TAG[targetPrefix] || item.lang || 'en-US';
      }
      synth.speak(utter);
    }
    return true;
  } catch {
    return false;
  }
}

export function speakVoiceCue(text: string, lang = 'en'): boolean {
  return speakVoiceSequence([{ text, lang }]);
}

export function seedSeenAlertKeys(keys: Iterable<string>): void {
  controller.seedSeen(keys);
}

export function hasSeenAlertKey(key: string): boolean {
  return controller.hasSeen(key);
}

/**
 * Trigger buzzer and/or short voice cue when allowed by role/preferences,
 * deduplication, and cooldown safeguards.
 */
export function triggerAlertCue(
  req: AlertCueRequest,
  user?: AuthUser | null,
  prefsOverride?: AlertPreferences,
): { soundPlayed: boolean; voicePlayed: boolean; skippedReason?: string } {
  const prefs = prefsOverride ?? loadAlertPreferences(user);
  if (!req.force && !shouldTriggerAudioCue(req.level, prefs)) {
    return { soundPlayed: false, voicePlayed: false, skippedReason: 'filtered_or_muted' };
  }
  if (!controller.canFire(req)) {
    return { soundPlayed: false, voicePlayed: false, skippedReason: 'dedup_or_cooldown' };
  }

  controller.markFired(req);
  const soundPlayed = req.force || prefs.soundEnabled ? playBuzzerTone(req.level) : false;
  let voicePlayed = false;
  if (prefs.voiceEnabled || (req.force && req.voiceLangOverride)) {
    const activeVoiceLang = req.voiceLangOverride ?? prefs.voiceLang;
    if (req.cueKind) {
      const msgs = buildVoiceMessages(req.cueKind, activeVoiceLang, req.lang, req.cueCount);
      voicePlayed = speakVoiceSequence(msgs);
    } else if (req.voiceText) {
      voicePlayed = speakVoiceCue(req.voiceText, activeVoiceLang === 'auto' ? req.lang || 'en' : activeVoiceLang);
    }
  }
  return { soundPlayed, voicePlayed };
}
