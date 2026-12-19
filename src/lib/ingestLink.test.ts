import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLink, localToIso, canSubmit, describeTrace } from './ingestLink';

test('platforms are recognised from the link, including short and mobile hosts', () => {
  assert.equal(detectLink('https://www.youtube.com/watch?v=abc')?.platform, 'youtube');
  assert.equal(detectLink('https://youtu.be/abc')?.platform, 'youtube');
  assert.equal(detectLink('https://m.youtube.com/shorts/xyz')?.platform, 'youtube');
  assert.equal(detectLink('https://x.com/user/status/1')?.platform, 'x');
  assert.equal(detectLink('https://twitter.com/user/status/1')?.platform, 'x');
  assert.equal(detectLink('https://old.reddit.com/r/india/comments/1')?.platform, 'reddit');
  assert.equal(detectLink('https://t.me/channel/12')?.platform, 'telegram');
  assert.equal(detectLink('https://www.instagram.com/p/abc/')?.platform, 'instagram');
  assert.equal(detectLink('https://factly.in/some-article')?.platform, 'news');
});

test('a look-alike host is not mistaken for a platform', () => {
  assert.equal(detectLink('https://notyoutube.com/watch')?.platform, 'news');
  assert.equal(detectLink('https://youtube.com.evil.example/x')?.platform, 'news');
});

test('a missing scheme is added; spaces and quotes are tolerated around the link only', () => {
  assert.equal(detectLink('  "factly.in/a-b"  ')?.url, 'https://factly.in/a-b');
  assert.equal(detectLink('<https://x.com/u/status/1>')?.platform, 'x');
});

test('things that are not web links are rejected', () => {
  for (const bad of ['', '   ', 'not a url at all', 'example', 'ftp://example.com/x', 'javascript:alert(1)', 'localhost']) {
    assert.equal(detectLink(bad), null, bad);
  }
});

test('the posting time is sent as an instant, and empty or bad input as nothing', () => {
  assert.equal(localToIso(''), '');
  assert.equal(localToIso('garbage'), '');
  const iso = localToIso('2026-12-08T14:30');
  assert.match(iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(new Date(iso).getTime(), new Date('2026-12-08T14:30').getTime());
});

test('the form requires both claim text and a valid link before it can be sent', () => {
  assert.equal(canSubmit('', ''), false);
  assert.equal(canSubmit('   ', 'not a link'), false);
  assert.equal(canSubmit('Some claim', ''), false);
  assert.equal(canSubmit('Some claim', 'not a link'), false);
  assert.equal(canSubmit('', 'https://factly.in/x'), false);
  assert.equal(canSubmit('Some claim', 'https://factly.in/x'), true);
});

test('the trace is described honestly: earliest found, one source, or nothing', () => {
  assert.match(
    describeTrace({ patientZero: { username: 'Kumar News', firstSeenTimestamp: '2026-12-08T08:44:58Z' }, timeline: [1, 2, 3] }),
    /Earliest sighting found: Kumar News at 2026-12-08T08:44:58Z \(3 sources in all\)/,
  );
  assert.match(describeTrace({ patientZero: { username: 'factly.in' }, timeline: [1] }), /Only one source found: factly\.in\./);
  assert.match(describeTrace({ patientZero: { username: 'unknown' }, timeline: [] }), /No source could be identified/);
  assert.match(describeTrace(undefined), /No source could be identified/);
});
