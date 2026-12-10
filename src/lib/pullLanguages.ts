/**
 * Which languages "Pull Live" covers.
 *
 * A pull covers a few languages, not all eleven, so its cost stays the same.
 * The person picks how: "auto" rotates through every language over repeated
 * pulls, "core" is the original four, or one language of their choice.
 *
 * Kept free of React so the rules can be tested on their own
 * (npm run test:pull).
 */

/** Every language a claim can be written in, in the order the filters list them. */
export const CLAIM_LANGUAGE_CODES = [
  'en', 'hi', 'mr', 'te', 'gu', 'bn', 'ta', 'kn', 'ml', 'pa', 'ur',
] as const;
export type ClaimLanguageCode = (typeof CLAIM_LANGUAGE_CODES)[number];

export function isClaimLanguage(code: unknown): code is ClaimLanguageCode {
  return typeof code === 'string' && (CLAIM_LANGUAGE_CODES as readonly string[]).includes(code);
}

/** The original four: what a pull covered before the others were added. */
export const CORE_PULL_LANGUAGES: readonly ClaimLanguageCode[] = ['te', 'hi', 'en', 'mr'];

export type PullChoice = 'auto' | 'core' | ClaimLanguageCode;

export const DEFAULT_PULL_CHOICE: PullChoice = 'auto';
export const PULL_CHOICE_STORAGE_KEY = 'truthlens.pullLanguages';

export function isPullChoice(value: unknown): value is PullChoice {
  return value === 'auto' || value === 'core' || isClaimLanguage(value);
}

/** The saved choice, or the default if nothing valid was saved (or storage is blocked). */
export function loadPullChoice(storage?: Pick<Storage, 'getItem'> | null): PullChoice {
  try {
    const saved = storage?.getItem(PULL_CHOICE_STORAGE_KEY);
    return isPullChoice(saved) ? saved : DEFAULT_PULL_CHOICE;
  } catch {
    return DEFAULT_PULL_CHOICE;
  }
}

export function savePullChoice(choice: PullChoice, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(PULL_CHOICE_STORAGE_KEY, choice);
  } catch {
    // private mode / blocked storage: the choice just lasts until reload
  }
}

/** The `languages` value the pull endpoint expects. */
export function pullLanguagesParam(choice: PullChoice): string {
  return isPullChoice(choice) ? choice : DEFAULT_PULL_CHOICE;
}
