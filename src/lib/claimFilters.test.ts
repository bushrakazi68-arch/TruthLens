import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClaimSeverity, IncidentClaim } from '../types';
import {
  NO_FILTERS,
  applyFilters,
  claimDomain,
  claimLanguage,
  claimReview,
  facetCounts,
  hasActiveFilters,
  matchesQuery,
  sortClaims,
} from './claimFilters';
import { severityOf } from './ui';

type Overrides = {
  id: string;
  claimText?: string;
  content?: string;
  language?: 'en' | 'hi' | 'mr' | 'te';
  category?: string;
  severity?: ClaimSeverity;
  confidence?: number;
  review?: 'pending' | 'rejected' | 'approved';
  stage?: string;
  author?: string;
  keywords?: string[];
};

function claim(o: Overrides): IncidentClaim {
  return {
    id: o.id,
    title: o.claimText ?? 'title',
    claimText: o.claimText ?? 'a claim',
    category: o.category ?? 'other',
    ingestion: {
      id: o.id, timestamp: '2026-12-09T10:00:00Z', platform: 'rss', authorHandle: o.author ?? 'BBC News',
      authorFollowers: 0, content: o.content ?? 'original post', velocityPerMin: 0,
      engagement: { reposts: 0, likes: 0, views: 0 }, mediaType: 'text', language: o.language,
    },
    detector: {
      veracityScore: 50, confidence: o.confidence ?? 50, severity: o.severity ?? 'medium',
      manipulationTechniques: [], flaggedKeywords: o.keywords ?? [], reasoning: '', processingTimeMs: 0,
    },
    humanReview: { status: o.review ?? 'pending' },
    currentStage: o.stage ?? 'rag_drafter',
  } as unknown as IncidentClaim;
}

// Server order: most recently updated first.
const DATA = [
  claim({ id: 'c1', claimText: 'Hot lemon water cures cancer', category: 'public_health', severity: 'critical', confidence: 95, language: 'en', review: 'pending' }),
  claim({ id: 'c2', claimText: 'Opposition walkout video is a year old', content: 'लोकसभेतून वॉकआउट', category: 'elections_civic', severity: 'medium', confidence: 70, language: 'mr', review: 'pending', author: 'Vishvas News Marathi' }),
  claim({ id: 'c3', claimText: 'Rahul Gandhi AI video is fake', content: 'राहुल गांधी का AI एडिटेड वीडियो वायरल', category: 'elections_civic', severity: 'high', confidence: 88, language: 'hi', review: 'approved', stage: 'dispatched', keywords: ['एआई एडिटेड'] }),
  claim({ id: 'c4', claimText: 'Theft at actress house', content: 'హీరోయిన్ జాన్వీ కపూర్ ఇంట్లో దొంగతనం', category: 'other', severity: 'low', confidence: 80, language: 'te', review: 'pending' }),
  claim({ id: 'c5', claimText: 'Old claim without a language tag', severity: 'low', confidence: 40, review: 'rejected' }),
];
const ids = (list: IncidentClaim[]) => list.map((c) => c.id);

test('no filters shows everything in the given order', () => {
  assert.deepEqual(ids(applyFilters(DATA, NO_FILTERS)), ['c1', 'c2', 'c3', 'c4', 'c5']);
  assert.equal(hasActiveFilters(NO_FILTERS), false);
});

test('search matches the English claim, ignoring case', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'LEMON' })), ['c1']);
});

test('search matches the original post in Hindi, Marathi and Telugu', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'वायरल' })), ['c3']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'वॉकआउट' })), ['c2']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'దొంగతనం' })), ['c4']);
});

test('search matches id, source, domain label and flagged keywords', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'c4' })), ['c4']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'vishvas' })), ['c2']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'public health' })), ['c1']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'एआई' })), ['c3']);
});

test('every typed word must match, in any order', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'video  year' })), ['c2']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, query: 'video lemon' })), []);
});

test('blank or whitespace search matches everything and is not an active filter', () => {
  assert.equal(matchesQuery(DATA[0], '   '), true);
  assert.equal(hasActiveFilters({ ...NO_FILTERS, query: '  ' }), false);
  assert.equal(hasActiveFilters({ ...NO_FILTERS, query: 'x' }), true);
});

test('language filter, with untagged claims counting as English', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, language: 'hi' })), ['c3']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, language: 'en' })), ['c1', 'c5']);
  assert.equal(claimLanguage(DATA[4]), 'en');
});

test('severity filter', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, severity: 'critical' })), ['c1']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, severity: 'low' })), ['c4', 'c5']);
});

test('domain filter', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, domain: 'elections_civic' })), ['c2', 'c3']);
  assert.equal(claimDomain(DATA[4]), 'other');
});

test('status filter uses the same labels as the cards', () => {
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, review: 'Resolved' })), ['c3']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, review: 'Rejected' })), ['c5']);
  assert.deepEqual(ids(applyFilters(DATA, { ...NO_FILTERS, review: 'Under Review' })), ['c1', 'c2', 'c4']);
  assert.equal(claimReview(DATA[2]), 'Resolved');
});

test('filters combine: all of them must hold', () => {
  const f = { ...NO_FILTERS, domain: 'elections_civic' as const, severity: 'high' as const };
  assert.deepEqual(ids(applyFilters(DATA, f)), ['c3']);
  assert.deepEqual(ids(applyFilters(DATA, { ...f, language: 'mr' })), []);
  assert.deepEqual(ids(applyFilters(DATA, { ...f, query: 'rahul' })), ['c3']);
  assert.deepEqual(ids(applyFilters(DATA, { ...f, query: 'lemon' })), []);
});

test('a filter row never counts its own selection against itself', () => {
  const f = { ...NO_FILTERS, severity: 'critical' as const };
  const counts = facetCounts(DATA, f, 'severity', severityOf);
  assert.equal(counts.get('critical'), 1);
  assert.equal(counts.get('low'), 2);            // still visible, not zeroed by choosing Critical
});

test('counts respect the OTHER filters and the search', () => {
  const f = { ...NO_FILTERS, domain: 'elections_civic' as const };
  const bySeverity = facetCounts(DATA, f, 'severity', severityOf);
  assert.equal(bySeverity.get('high'), 1);
  assert.equal(bySeverity.get('medium'), 1);
  assert.equal(bySeverity.get('critical'), undefined);
  const searched = facetCounts(DATA, { ...NO_FILTERS, query: 'video' }, 'language', claimLanguage);
  assert.equal(searched.get('mr'), 1);
  assert.equal(searched.get('hi'), 1);
  assert.equal(searched.get('te'), undefined);
});

test('a number shown on a chip equals the claims shown after clicking it', () => {
  const base = { ...NO_FILTERS, query: 'video' };
  const counts = facetCounts(DATA, base, 'language', claimLanguage);
  for (const [lang, n] of counts) {
    assert.equal(applyFilters(DATA, { ...base, language: lang }).length, n, lang);
  }
});

test('sorting: recent keeps server order, oldest reverses it', () => {
  assert.deepEqual(ids(sortClaims(DATA, 'recent')), ['c1', 'c2', 'c3', 'c4', 'c5']);
  assert.deepEqual(ids(sortClaims(DATA, 'oldest')), ['c5', 'c4', 'c3', 'c2', 'c1']);
});

test('sorting by severity puts critical first and keeps recency among equals', () => {
  assert.deepEqual(ids(sortClaims(DATA, 'severity')), ['c1', 'c3', 'c2', 'c4', 'c5']);
});

test('sorting by confidence is highest first', () => {
  assert.deepEqual(ids(sortClaims(DATA, 'confidence')), ['c1', 'c3', 'c4', 'c2', 'c5']);
});

test('sorting never changes the input array', () => {
  const copy = [...DATA];
  sortClaims(DATA, 'severity');
  sortClaims(DATA, 'oldest');
  assert.deepEqual(DATA, copy);
});

test('an empty list is handled everywhere', () => {
  assert.deepEqual(applyFilters([], { ...NO_FILTERS, query: 'x' }), []);
  assert.deepEqual(sortClaims([], 'severity'), []);
  assert.equal(facetCounts([], NO_FILTERS, 'language', claimLanguage).size, 0);
});
