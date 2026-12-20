export interface VoiceLanguageOption {
  code: string;
  label: string;
  native: string;
  group: 'auto' | 'india' | 'global';
  note?: string;
}

export const VOICE_LANGUAGES: VoiceLanguageOption[] = [
  { code: 'auto', label: 'Auto-detect', native: 'Auto', group: 'auto', note: 'Matches your spoken language automatically' },

  // Prioritized India-focused & mixed languages
  { code: 'en', label: 'English', native: 'English', group: 'india' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', group: 'india' },
  { code: 'hinglish', label: 'Hinglish', native: 'Hinglish', group: 'india', note: 'Hindi-English conversational mix' },
  { code: 'mr', label: 'Marathi', native: 'मराठी', group: 'india' },
  { code: 'gu', label: 'Gujarati', native: 'ગુજરાતી', group: 'india' },
  { code: 'bn', label: 'Bengali', native: 'বাংলা', group: 'india' },
  { code: 'ta', label: 'Tamil', native: 'தமிழ்', group: 'india' },
  { code: 'te', label: 'Telugu', native: 'తెలుగు', group: 'india' },
  { code: 'kn', label: 'Kannada', native: 'ಕನ್ನಡ', group: 'india' },
  { code: 'ml', label: 'Malayalam', native: 'മലയാളം', group: 'india' },
  { code: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', group: 'india' },
  { code: 'ur', label: 'Urdu', native: 'اردو', group: 'india' },
  { code: 'or', label: 'Odia', native: 'ଓଡ଼ିଆ', group: 'india' },
  { code: 'as', label: 'Assamese', native: 'অসমীয়া', group: 'india' },

  // Global languages
  { code: 'es', label: 'Spanish', native: 'Español', group: 'global' },
  { code: 'fr', label: 'French', native: 'Français', group: 'global' },
  { code: 'de', label: 'German', native: 'Deutsch', group: 'global' },
  { code: 'ar', label: 'Arabic', native: 'العربية', group: 'global' },
  { code: 'zh', label: 'Chinese', native: '中文', group: 'global' },
  { code: 'ja', label: 'Japanese', native: '日本語', group: 'global' },
  { code: 'ko', label: 'Korean', native: '한국어', group: 'global' },
  { code: 'pt', label: 'Portuguese', native: 'Português', group: 'global' },
  { code: 'ru', label: 'Russian', native: 'Русский', group: 'global' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', group: 'global' },
];

export const VOICE_LANGUAGE_MAP: Record<string, VoiceLanguageOption> = VOICE_LANGUAGES.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<string, VoiceLanguageOption>,
);

const VOICE_LANG_STORAGE_KEY = 'truthlens_voice_lang';

export function loadSavedVoiceLanguage(): string {
  try {
    const saved = localStorage.getItem(VOICE_LANG_STORAGE_KEY);
    if (saved && VOICE_LANGUAGE_MAP[saved]) return saved;
  } catch {
    // ignore storage access issues
  }
  return 'en';
}

export function saveVoiceLanguage(code: string): void {
  try {
    localStorage.setItem(VOICE_LANG_STORAGE_KEY, code);
  } catch {
    // ignore
  }
}

export function getVoiceLanguageLabel(code: string): string {
  const item = VOICE_LANGUAGE_MAP[code];
  if (!item) return code;
  if (item.code === 'auto') return 'Auto-detect';
  return item.label === item.native ? item.label : `${item.label} (${item.native})`;
}

const NATIVE_SCRIPT_HINTS: Record<string, string> = {
  hi: 'Devanagari script (हिन्दी)',
  mr: 'Devanagari script (मराठी)',
  gu: 'Gujarati script (ગુજરાતી)',
  bn: 'Bengali script (বাংলা)',
  ta: 'Tamil script (தமிழ்)',
  te: 'Telugu script (తెలుగు)',
  kn: 'Kannada script (ಕನ್ನಡ)',
  ml: 'Malayalam script (മലയാളം)',
  pa: 'Gurmukhi script (ਪੰਜਾਬੀ)',
  ur: 'Urdu script (اردو)',
  or: 'Odia script (ଓଡ଼ିଆ)',
  as: 'Assamese script (অসমীয়া)',
  ar: 'Arabic script (العربية)',
  zh: 'Chinese script (中文)',
  ja: 'Japanese script (日本語)',
  ko: 'Korean script (한국어)',
  ru: 'Cyrillic script (Русский)',
};

export function getVoiceLanguageDirective(code: string): string {
  const item = VOICE_LANGUAGE_MAP[code];
  if (!item || code === 'auto') return 'auto-detect (match the user’s language)';
  if (code === 'hinglish') {
    return 'Hinglish (natural Hindi-English conversational mix in Latin script)';
  }
  const scriptHint = NATIVE_SCRIPT_HINTS[code];
  const base = item.label === item.native ? item.label : `${item.label} (${item.native})`;
  return scriptHint
    ? `${base} — speak in natural ${item.label} AND print transcripts strictly in ${scriptHint}`
    : `${base} — speak and print transcripts strictly in ${item.label}`;
}

const LANGUAGE_ALIAS_MAP: Record<string, string> = {
  english: 'en',
  hindi: 'hi',
  hinglish: 'hinglish',
  marathi: 'mr',
  gujarati: 'gu',
  gujrati: 'gu',
  bengali: 'bn',
  bangla: 'bn',
  tamil: 'ta',
  telugu: 'te',
  telgu: 'te',
  telagu: 'te',
  kannada: 'kn',
  kanada: 'kn',
  malayalam: 'ml',
  punjabi: 'pa',
  urdu: 'ur',
  odia: 'or',
  oriya: 'or',
  assamese: 'as',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  arabic: 'ar',
  chinese: 'zh',
  mandarin: 'zh',
  japanese: 'ja',
  korean: 'ko',
  portuguese: 'pt',
  russian: 'ru',
  indonesian: 'id',
};

const NATIVE_COMMAND_PATTERNS: Array<[RegExp, string]> = [
  [/తెలుగులో|తెలుగు\s*భాష|telugu\s*(?:lo|me|mein)/i, 'te'],
  [/हिन्दी\s*में|हिंदी\s*में|hindi\s*(?:me|mein)/i, 'hi'],
  [/मराठीत|मराठी\s*मध्ये|marathi\s*(?:madhe|me|mein)/i, 'mr'],
  [/தமிழில்|tamil\s*(?:la|lo|me)/i, 'ta'],
  [/ಕನ್ನಡದಲ್ಲಿ|kannada\s*(?:dalli|me)/i, 'kn'],
  [/മലയാളത്തിൽ|malayalam\s*(?:til|me)/i, 'ml'],
  [/বাংলায়|bengali\s*(?:te|me)/i, 'bn'],
  [/ગુજરાતીમાં|gujarati\s*(?:ma|me)/i, 'gu'],
  [/ਪੰਜਾਬੀ\s*ਵਿੱਚ|punjabi\s*(?:vich|me)/i, 'pa'],
  [/اردو\s*میں|urdu\s*(?:me|mein)/i, 'ur'],
  [/ଓଡ଼ିଆରେ/i, 'or'],
  [/অসমীয়াত/i, 'as'],
];

const LANG_NAME_PATTERN = Object.keys(LANGUAGE_ALIAS_MAP).join('|');
const EXPLICIT_SWITCH_RE = new RegExp(
  `\\b(?:speak|speaking|talk|talking|reply|respond|answer|explain|say|tell|summarize|translate|switch|change|use|output|print|write|type|read)\\b[^.!?\\n]{0,40}\\b(?:in|to|into)\\s+(${LANG_NAME_PATTERN})\\b`,
  'i',
);
const SHORT_IN_LANG_RE = new RegExp(
  `^\\s*(?:please\\s+)?(?:in\\s+)?(${LANG_NAME_PATTERN})(?:\\s+(?:language|please|plz|only))?\\s*[.!?]*$`,
  'i',
);
const LANG_KEYWORD_RE = new RegExp(
  `\\b(${LANG_NAME_PATTERN})\\s+language\\b`,
  'i',
);

/**
 * Detects an explicit user command to switch/respond in a specific language
 * (e.g., "speaking in Telugu language.", "reply in Hindi", "తెలుగులో చెప్పు").
 */
export function detectRequestedLanguageCommand(text: string): string | null {
  const s = (text || '').trim();
  if (!s) return null;

  for (const [re, code] of NATIVE_COMMAND_PATTERNS) {
    if (re.test(s)) return code;
  }

  const m1 = s.match(EXPLICIT_SWITCH_RE);
  if (m1?.[1]) {
    return LANGUAGE_ALIAS_MAP[m1[1].toLowerCase()] || null;
  }

  const m2 = s.match(LANG_KEYWORD_RE);
  if (m2?.[1]) {
    return LANGUAGE_ALIAS_MAP[m2[1].toLowerCase()] || null;
  }

  const m3 = s.match(SHORT_IN_LANG_RE);
  if (m3?.[1]) {
    return LANGUAGE_ALIAS_MAP[m3[1].toLowerCase()] || null;
  }

  return null;
}

const HINGLISH_MARKERS =
  /\b(kya|hai|hain|nahi|nhi|batao|bataiye|kaise|kaisa|kaisi|samjhao|afwah|afwaah|sach|jhooth|jhoot|bharat|mein|aur|kyunki|kaun|kitna|kitne|abhi|chal|raha|rahi|rahe|dekho|bol|bolo|karo|karein|karen|matlab|theek|thik|hoga|hogi|honge|kuch|zyada|jyada|bahut|zaroori)\b/i;

const MARATHI_DEVANAGARI_MARKERS =
  /(^|\s)(आहे|आहेत|नाही|नाहीत|काय|कसे|कसा|कशी|सांगा|बघा|झाले|झाला|झाली|म्हणजे|येथे|साठी|आणि|पण|महाराष्ट्र|महाराष्ट्रातील|अफवा)(?=\s|[।?!.,]|$)/;
const HINDI_DEVANAGARI_MARKERS =
  /(^|\s)(है|हैं|नहीं|क्या|कैसे|बताओ|बताइए|रहा|रही|रहे|में|अफवाह|भारत)(?=\s|[।?!.,]|$)/;

/**
 * Fast (<1 ms) deterministic script & Hinglish language detector used to give
 * instant UI feedback and accurate language anchoring in Auto-detect mode.
 */
export function detectLanguageFromText(text: string): string | null {
  const s = (text || '').trim();
  if (!s) return null;

  if (/[\u0C00-\u0C7F]/.test(s)) return 'te'; // Telugu
  if (/[\u0B80-\u0BFF]/.test(s)) return 'ta'; // Tamil
  if (/[\u0980-\u09FF]/.test(s)) return /ৰ|ৱ/.test(s) ? 'as' : 'bn'; // Assamese / Bengali
  if (/[\u0A80-\u0AFF]/.test(s)) return 'gu'; // Gujarati
  if (/[\u0C80-\u0CFF]/.test(s)) return 'kn'; // Kannada
  if (/[\u0D00-\u0D7F]/.test(s)) return 'ml'; // Malayalam
  if (/[\u0A00-\u0A7F]/.test(s)) return 'pa'; // Punjabi (Gurmukhi)
  if (/[\u0B00-\u0B7F]/.test(s)) return 'or'; // Odia
  if (/[\u0900-\u097F]/.test(s)) {
    if (MARATHI_DEVANAGARI_MARKERS.test(s) && !HINDI_DEVANAGARI_MARKERS.test(s)) return 'mr';
    if (MARATHI_DEVANAGARI_MARKERS.test(s) && /(आहे|सांगा|काय|महाराष्ट्रातील)/.test(s)) return 'mr';
    return 'hi';
  }
  if (/[\u0600-\u06FF]/.test(s)) {
    return /[ٹڈڑںےھ]/.test(s) ? 'ur' : 'ar'; // Urdu vs Arabic
  }
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';

  // Latin script: check Hinglish before defaulting to English / European cues
  if (HINGLISH_MARKERS.test(s)) return 'hinglish';
  if (/\b(qué|cómo|cuál|noticias|bulos|españa|por qué|dónde)\b/i.test(s)) return 'es';
  if (/\b(quoi|comment|quelles|désinformation|pourquoi|bonjour|français)\b/i.test(s)) return 'fr';
  if (/\b(was|wie|warum|welche|falschmeldungen|deutschland)\b/i.test(s)) return 'de';
  if (/\b(como|quais|notícias|desinformação|por que|português)\b/i.test(s)) return 'pt';
  if (/\b(apa|bagaimana|hoaks|berita|indonesia|kenapa)\b/i.test(s)) return 'id';

  if (/[a-zA-Z]{2,}/.test(s)) return 'en';
  return null;
}
