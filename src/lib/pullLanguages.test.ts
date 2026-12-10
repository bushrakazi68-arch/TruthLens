import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLAIM_LANGUAGE_CODES,
  CORE_PULL_LANGUAGES,
  DEFAULT_PULL_CHOICE,
  PULL_CHOICE_STORAGE_KEY,
  isClaimLanguage,
  isPullChoice,
  loadPullChoice,
  pullLanguagesParam,
  savePullChoice,
} from './pullLanguages';
import { LANGUAGES } from '../i18n/translations';

const store = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return {
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
    data,
  };
};

test('the eleven claim languages are all in the UI language list, first', () => {
  assert.equal(CLAIM_LANGUAGE_CODES.length, 11);
  assert.deepEqual(LANGUAGES.slice(0, 11).map((l) => l.code).sort(), [...CLAIM_LANGUAGE_CODES].sort());
});

test('the core pull is the original four languages', () => {
  assert.deepEqual([...CORE_PULL_LANGUAGES].sort(), ['en', 'hi', 'mr', 'te']);
});

test('only known languages, auto and core are valid choices', () => {
  for (const ok of ['auto', 'core', 'bn', 'ta', 'kn', 'ml', 'gu', 'pa', 'ur', 'en']) assert.ok(isPullChoice(ok), ok);
  for (const bad of ['', 'xx', 'bn,ta', 'fr', null, undefined, 3]) assert.ok(!isPullChoice(bad), String(bad));
  assert.ok(isClaimLanguage('ur'));
  assert.ok(!isClaimLanguage('fr'));
});

test('a saved choice is restored, and a bad or missing one falls back to auto', () => {
  assert.equal(loadPullChoice(store({ [PULL_CHOICE_STORAGE_KEY]: 'kn' })), 'kn');
  assert.equal(loadPullChoice(store({ [PULL_CHOICE_STORAGE_KEY]: 'nonsense' })), DEFAULT_PULL_CHOICE);
  assert.equal(loadPullChoice(store()), DEFAULT_PULL_CHOICE);
  assert.equal(loadPullChoice(null), DEFAULT_PULL_CHOICE);
  assert.equal(loadPullChoice({ getItem: () => { throw new Error('blocked'); } }), DEFAULT_PULL_CHOICE);
});

test('saving a choice stores it, and blocked storage does not throw', () => {
  const s = store();
  savePullChoice('ta', s);
  assert.equal(s.data[PULL_CHOICE_STORAGE_KEY], 'ta');
  assert.doesNotThrow(() => savePullChoice('ta', { setItem: () => { throw new Error('full'); } }));
  assert.doesNotThrow(() => savePullChoice('ta', null));
});

test('the request value is the choice itself, never anything unvalidated', () => {
  assert.equal(pullLanguagesParam('bn'), 'bn');
  assert.equal(pullLanguagesParam('core'), 'core');
  assert.equal(pullLanguagesParam('auto'), 'auto');
  assert.equal(pullLanguagesParam('x,y' as never), 'auto');
});
