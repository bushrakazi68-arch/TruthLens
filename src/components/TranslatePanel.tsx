import React, { useEffect, useState } from 'react';
import { Languages, Loader2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { LANGUAGES } from '../i18n/translations';

interface Props {
  /** Field name -> original English text. */
  fields: Record<string, string>;
  /** Rendered with the active text for each field. */
  children: (text: Record<string, string>, translated: boolean) => React.ReactNode;
}

/**
 * Automatically translates agent output (claim + counter-narrative) into the
 * user's selected display language whenever `lang !== 'en'`, while keeping
 * a toggle to inspect the verified English original.
 */
export const TranslatePanel: React.FC<Props> = ({ fields, children }) => {
  const { lang, tr } = useLanguage();
  const [translated, setTranslated] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);

  const fieldsKey = JSON.stringify(
    Object.keys(fields).map((k) => `${k}:${(fields[k] || '').slice(0, 48)}`),
  );

  useEffect(() => {
    setTranslated(null);
    setShowOriginal(false);
    if (lang === 'en') return;

    let cancelled = false;
    setBusy(true);
    fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: lang, fields }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.fields) {
          setTranslated(data.fields);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setBusy(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, fieldsKey]);

  const isTranslated = lang !== 'en' && !showOriginal && Boolean(translated);
  const active = isTranslated && translated ? translated : fields;
  const native = LANGUAGES.find((l) => l.code === lang)?.native ?? 'English';

  return (
    <div className="space-y-3">
      {lang !== 'en' && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowOriginal((v) => !v)}
            disabled={busy && !translated}
            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-[11px] font-semibold border border-[#14E6B8]/40 text-[#14E6B8] hover:bg-[#14E6B8] hover:text-[#04211A] transition-all cursor-pointer disabled:opacity-50"
          >
            {busy && !translated ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Languages className="w-3 h-3" />
            )}
            <span>
              {busy && !translated
                ? tr('Translating...')
                : showOriginal
                ? `${tr('Show in')} ${native}`
                : tr('Show English original')}
            </span>
          </button>

          {isTranslated && (
            <span className="text-[11px] italic text-amber-400/90">
              {tr('Machine translation of the verified English analysis.')}
            </span>
          )}
        </div>
      )}

      {children(active, isTranslated)}
    </div>
  );
};
