import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_EVIDENCE_FILTERS,
  describeNewsApi,
  describeRefresh,
  domainTally,
  formatWhen,
  hasActiveEvidenceFilters,
  languageOf,
  matchesEvidence,
  matchesEvidenceQuery,
  newestLive,
  sourceTypeOf,
  type EvidenceDoc,
} from './evidence';

const DOCS: EvidenceDoc[] = [
  { id: 'a', text: 'Snopes: Hot water does not cure cancer', publisher: 'Snopes', domain: 'public_health' },
  { id: 'b', text: 'BOOM Hindi: राहुल गांधी का AI वीडियो', publisher: 'BOOM Hindi', domain: 'elections_civic',
    source_type: 'live', language: 'hi', fetched_at: '2026-12-09T10:00:00Z', url: 'https://b.test', used_by: [{ id: 'c1', claim: 'x', category: 'elections_civic' }] },
  { id: 'c', text: 'Newsmeter Telugu: నిపా వైరస్ అలర్ట్', publisher: 'Newsmeter Telugu', domain: 'public_health',
    source_type: 'live', language: 'te', fetched_at: '2026-12-09T12:00:00Z' },
  { id: 'd', text: 'WHO says the vaccine is safe', publisher: 'Added by you', domain: 'public_health', source_type: 'user', language: 'en' },
];
const ids = (l: EvidenceDoc[]) => l.map((d) => d.id);
const all = (f = NO_EVIDENCE_FILTERS, domain: Parameters<typeof matchesEvidence>[2] = 'all') =>
  ids(DOCS.filter((d) => matchesEvidence(d, f, domain)));

test('documents without a source type are the curated seed set, in English', () => {
  assert.equal(sourceTypeOf(DOCS[0]), 'seed');
  assert.equal(languageOf(DOCS[0]), 'en');
  assert.equal(sourceTypeOf({ id: 'z', text: 't', source_type: 'weird' }), 'seed');
  assert.equal(languageOf({ id: 'z', text: 't', language: 'fr' }), 'en');
});

test('no filters shows everything', () => {
  assert.deepEqual(all(), ['a', 'b', 'c', 'd']);
  assert.equal(hasActiveEvidenceFilters(NO_EVIDENCE_FILTERS), false);
});

test('filter by source type', () => {
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, source: 'live' }), ['b', 'c']);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, source: 'user' }), ['d']);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, source: 'seed' }), ['a']);
});

test('filter by language, with untagged documents counting as English', () => {
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, language: 'hi' }), ['b']);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, language: 'te' }), ['c']);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, language: 'en' }), ['a', 'd']);
});

test('filter by domain and by "in use"', () => {
  assert.deepEqual(all(NO_EVIDENCE_FILTERS, 'public_health'), ['a', 'c', 'd']);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, onlyUsed: true }), ['b']);
});

test('filters combine', () => {
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, source: 'live', language: 'te' }, 'public_health'), ['c']);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, source: 'live', language: 'te' }, 'elections_civic'), []);
});

test('search matches text and publisher, any order, Indic included', () => {
  assert.equal(matchesEvidenceQuery(DOCS[0], 'CANCER snopes'), true);
  assert.equal(matchesEvidenceQuery(DOCS[1], 'గాంధీ'), false);
  assert.equal(matchesEvidenceQuery(DOCS[1], 'गांधी वीडियो'), true);
  assert.equal(matchesEvidenceQuery(DOCS[2], 'నిపా'), true);
  assert.equal(matchesEvidenceQuery(DOCS[0], 'cancer vaccine'), false);
  assert.equal(matchesEvidenceQuery(DOCS[0], '   '), true);
  assert.deepEqual(all({ ...NO_EVIDENCE_FILTERS, query: 'boom' }), ['b']);
});

test('a query alone counts as an active filter', () => {
  assert.equal(hasActiveEvidenceFilters({ ...NO_EVIDENCE_FILTERS, query: ' x ' }), true);
  assert.equal(hasActiveEvidenceFilters({ ...NO_EVIDENCE_FILTERS, query: '  ' }), false);
});

test('newest live evidence comes first and only live is included', () => {
  assert.deepEqual(ids(newestLive(DOCS, 5)), ['c', 'b']);
  assert.deepEqual(ids(newestLive(DOCS, 1)), ['c']);
  assert.deepEqual(newestLive([], 3), []);
});

test('category tally counts live documents separately', () => {
  const t = domainTally(DOCS);
  assert.deepEqual(t.get('public_health'), { total: 3, live: 1 });
  assert.deepEqual(t.get('elections_civic'), { total: 1, live: 1 });
  assert.equal(t.get('geopolitics'), undefined);
});

test('NewsAPI quota is described in plain words', () => {
  const base = { enabled: true, rss_feeds: {}, factcheck_api: { configured: false } };
  assert.equal(describeNewsApi(undefined), 'NewsAPI: no key');
  assert.equal(describeNewsApi({ ...base, newsapi: { configured: false, used_today: 0, daily_budget: 20, blocked: false } }), 'NewsAPI: no key');
  assert.equal(describeNewsApi({ ...base, newsapi: { configured: true, used_today: 3, daily_budget: 20, blocked: false } }), 'NewsAPI: 3/20 requests used today');
  assert.equal(describeNewsApi({ ...base, newsapi: { configured: true, used_today: 3, daily_budget: 20, blocked: true } }), 'NewsAPI: limit reached for today');
});

test('dates: bad or missing input gives an empty string', () => {
  assert.equal(formatWhen(undefined), '');
  assert.equal(formatWhen(''), '');
  assert.equal(formatWhen('not a date'), '');
  assert.notEqual(formatWhen('2026-12-09T10:00:00Z'), '');
});

test('the result of finding live evidence is explained in one sentence', () => {
  assert.match(describeRefresh({ live_found: 2, drafted: true, sources: 2 }), /Found 2 live documents.*redrafted from 2 sources/);
  assert.match(describeRefresh({ live_found: 1, drafted: true, sources: 1 }), /Found 1 live document\. .*1 source\./);
  assert.match(describeRefresh({ live_found: 0, drafted: false }), /No live evidence/);
  assert.match(describeRefresh({ live_found: 3, drafted: false }), /none of them address this specific claim/);
  assert.match(describeRefresh({ live_found: 1, drafted: false, narrative_error: 'quota' }), /could not be written \(quota\)/);
});
