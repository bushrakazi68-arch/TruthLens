import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { LANGUAGES, Lang, TRANSLATIONS, translate } from '../i18n/translations';

interface LanguageContextType {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** Look up a UI dictionary key in the active language (auto-translates if missing). */
  t: (key: string) => string;
  /** Subject-domain label in the active language. */
  td: (domain: string) => string;
  /** Translate any UI or news/claim string to the active language (and non-English news to English when lang==='en'). */
  tr: (text: string) => string;
  isTranslating: boolean;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

const STORAGE_KEY = 'truthlens_lang';
const CACHE_STORAGE_KEY = 'truthlens_tr_cache_v1';
const VALID_CODES = new Set<string>(LANGUAGES.map((l) => l.code));
const NON_LATIN_RE = /[^\u0000-\u024F\u2000-\u206F\s]/;

function loadCache(): Map<string, string> {
  const m = new Map<string, string>();
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === 'string') m.set(k, v);
        }
      }
    }
  } catch {
    // ignore
  }
  return m;
}

function persistCache(cache: Map<string, string>): void {
  try {
    const entries = Array.from(cache.entries()).slice(-1200);
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

function shouldSkipTranslation(text: string, target: Lang): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 2) return true;
  // Pure numbers, dates/counters, claim IDs, or URLs
  if (/^[\d\s.,:%+\-/~·|()[\]]+$/.test(trimmed)) return true;
  if (/^clm-[0-9a-f]+$/i.test(trimmed)) return true;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  if (target === 'en') {
    return !NON_LATIN_RE.test(trimmed);
  }
  return false;
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && VALID_CODES.has(saved)) return saved as Lang;
    } catch {
      // storage unavailable; default to English
    }
    return 'en';
  });

  const [, setVersion] = useState(0);
  const [isTranslating, setIsTranslating] = useState(false);

  const cacheRef = useRef<Map<string, string> | null>(null);
  if (!cacheRef.current) {
    cacheRef.current = loadCache();
  }

  const pendingRef = useRef<Map<string, Set<string>>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());
  const failedRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('lang', lang);
  }, [lang]);

  const flushBatch = useCallback(async (targetLang: Lang) => {
    const bucket = pendingRef.current.get(targetLang);
    if (!bucket || bucket.size === 0) return;

    const batch = Array.from(bucket).slice(0, 60);
    for (const item of batch) {
      bucket.delete(item);
      inFlightRef.current.add(`${targetLang}:${item}`);
    }
    if (bucket.size > 0 && timerRef.current === null) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void flushBatch(targetLang);
      }, 60);
    }

    setIsTranslating(true);
    try {
      const res = await fetch('/api/translate/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: targetLang, texts: batch }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const translations: string[] = Array.isArray(data?.translations) ? data.translations : [];
      const cache = cacheRef.current!;
      let changed = false;
      batch.forEach((orig, idx) => {
        const key = `${targetLang}:${orig}`;
        inFlightRef.current.delete(key);
        const out = typeof translations[idx] === 'string' ? translations[idx].trim() : '';
        if (out) {
          cache.set(key, out);
          changed = true;
        } else {
          failedRef.current.add(key);
        }
      });
      if (changed) {
        persistCache(cache);
        setVersion((v) => v + 1);
      }
    } catch {
      for (const orig of batch) {
        const key = `${targetLang}:${orig}`;
        inFlightRef.current.delete(key);
        failedRef.current.add(key);
      }
    } finally {
      setIsTranslating(inFlightRef.current.size > 0);
    }
  }, []);

  const queueTranslation = useCallback(
    (text: string, targetLang: Lang) => {
      const clean = text.trim();
      const cacheKey = `${targetLang}:${clean}`;
      if (
        cacheRef.current!.has(cacheKey) ||
        inFlightRef.current.has(cacheKey) ||
        failedRef.current.has(cacheKey)
      ) {
        return;
      }
      let bucket = pendingRef.current.get(targetLang);
      if (!bucket) {
        bucket = new Set();
        pendingRef.current.set(targetLang, bucket);
      }
      if (!bucket.has(clean)) {
        bucket.add(clean);
      }
      if (timerRef.current === null) {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          void flushBatch(targetLang);
        }, 45);
      }
    },
    [flushBatch],
  );

  const setLang = useCallback((l: Lang) => {
    failedRef.current.clear();
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // non-fatal
    }
    document.documentElement.setAttribute('lang', l);
  }, []);

  const tr = useCallback(
    (rawText: string): string => {
      if (!rawText || typeof rawText !== 'string') return rawText || '';
      const clean = rawText.trim();
      if (shouldSkipTranslation(clean, lang)) return rawText;

      const cacheKey = `${lang}:${clean}`;
      const hit = cacheRef.current!.get(cacheKey);
      if (hit) return hit;

      queueTranslation(clean, lang);
      return rawText;
    },
    [lang, queueTranslation],
  );

  const t = useCallback(
    (key: string): string => {
      const direct = TRANSLATIONS[lang]?.[key];
      if (direct) return direct;
      const english = TRANSLATIONS.en?.[key] ?? key;
      if (lang === 'en') return english;
      return tr(english);
    },
    [lang, tr],
  );

  const td = useCallback(
    (domain: string): string => t(`domain.${domain || 'other'}`),
    [t],
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, t, td, tr, isTranslating }}>
      {children}
    </LanguageContext.Provider>
  );
};

/** Safe outside a provider: falls back to English rather than throwing. */
export const useLanguage = (): LanguageContextType => {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return {
      lang: 'en',
      setLang: () => {},
      t: (key: string) => translate('en', key),
      td: (domain: string) => translate('en', `domain.${domain || 'other'}`),
      tr: (text: string) => text,
      isTranslating: false,
    };
  }
  return ctx;
};
