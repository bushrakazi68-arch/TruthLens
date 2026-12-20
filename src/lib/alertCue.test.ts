import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AlertCueController,
  buildVoiceMessages,
  defaultAlertPreferences,
  isFactCheckerOrJournalist,
  resolveVoiceLanguages,
  shouldTriggerAudioCue,
} from './alertCue';

test('audio alerts default ON for journalists/fact-checkers and OFF for citizens', () => {
  const citizen = {
    id: 'u1',
    name: 'Citizen',
    email: 'c@example.com',
    provider: 'local',
    role: 'General Citizen',
    allowed_features: ['dashboard', 'live_claims'],
  };
  const journalist = {
    id: 'u2',
    name: 'Reporter',
    email: 'j@example.com',
    provider: 'local',
    role: 'Professional Journalist',
    is_journalist: true,
    allowed_features: ['dashboard', 'live_claims', 'human_review'],
  };

  assert.equal(isFactCheckerOrJournalist(citizen), false);
  assert.equal(isFactCheckerOrJournalist(journalist), true);
  assert.equal(isFactCheckerOrJournalist(null), false);

  const cPrefs = defaultAlertPreferences(citizen);
  assert.equal(cPrefs.soundEnabled, false);
  assert.equal(cPrefs.voiceEnabled, false);

  const jPrefs = defaultAlertPreferences(journalist);
  assert.equal(jPrefs.soundEnabled, true);
  assert.equal(jPrefs.voiceEnabled, true);
  assert.equal(jPrefs.minSeverity, 'high');
});

test('shouldTriggerAudioCue respects minSeverity and mute settings', () => {
  const highPrefs = { soundEnabled: true, voiceEnabled: false, minSeverity: 'high' as const, voiceLang: 'auto' as const, explicitlySet: true };
  assert.equal(shouldTriggerAudioCue('critical', highPrefs), true);
  assert.equal(shouldTriggerAudioCue('high', highPrefs), true);
  assert.equal(shouldTriggerAudioCue('warning', highPrefs), true);
  assert.equal(shouldTriggerAudioCue('official', highPrefs), true);
  assert.equal(shouldTriggerAudioCue('medium', highPrefs), false);
  assert.equal(shouldTriggerAudioCue('low', highPrefs), false);

  const critOnly = { ...highPrefs, minSeverity: 'critical' as const };
  assert.equal(shouldTriggerAudioCue('critical', critOnly), true);
  assert.equal(shouldTriggerAudioCue('high', critOnly), false);

  const allPrefs = { ...highPrefs, minSeverity: 'all' as const };
  assert.equal(shouldTriggerAudioCue('low', allPrefs), true);

  const muted = { soundEnabled: false, voiceEnabled: false, minSeverity: 'all' as const, voiceLang: 'auto' as const, explicitlySet: true };
  assert.equal(shouldTriggerAudioCue('critical', muted), false);
});

test('AlertCueController deduplicates keys and enforces cooldown window', () => {
  const ctrl = new AlertCueController();
  const req1 = { dedupKey: 'clm-1', level: 'critical' as const };
  assert.equal(ctrl.canFire(req1, 1000, 4500), true);
  ctrl.markFired(req1, 1000);

  // Duplicate key blocked even after cooldown
  assert.equal(ctrl.canFire(req1, 10_000, 4500), false);
  // New key blocked inside cooldown
  assert.equal(ctrl.canFire({ dedupKey: 'clm-2', level: 'high' }, 2500, 4500), false);
  // New key allowed after cooldown
  assert.equal(ctrl.canFire({ dedupKey: 'clm-2', level: 'high' }, 6000, 4500), true);
  // Forced test bypasses both
  assert.equal(ctrl.canFire({ ...req1, force: true }, 1200, 4500), true);
});

test('multilingual critical voice cues support English, Hindi, Telugu, and All 3', () => {
  assert.deepEqual(resolveVoiceLanguages('en', 'hi'), ['en']);
  assert.deepEqual(resolveVoiceLanguages('hi', 'en'), ['hi']);
  assert.deepEqual(resolveVoiceLanguages('te', 'en'), ['te']);
  assert.deepEqual(resolveVoiceLanguages('all', 'en'), ['en', 'hi', 'te']);
  assert.deepEqual(resolveVoiceLanguages('auto', 'hi'), ['hi']);
  assert.deepEqual(resolveVoiceLanguages('auto', 'te'), ['te']);
  assert.deepEqual(resolveVoiceLanguages('auto', 'en'), ['en']);

  const allCritical = buildVoiceMessages('critical_claim', 'all', 'en');
  assert.equal(allCritical.length, 3);
  assert.deepEqual(allCritical.map((m) => m.lang), ['en', 'hi', 'te']);
  assert.match(allCritical[0].text, /Critical/i);
  assert.match(allCritical[1].text, /गंभीर/);
  assert.match(allCritical[2].text, /తీవ్రమైన/);

  const pullHi = buildVoiceMessages('pull_done', 'hi', 'en', 3);
  assert.match(pullHi[0].text, /3/);
});
