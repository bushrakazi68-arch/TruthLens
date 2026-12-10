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
