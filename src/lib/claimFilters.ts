import { ClaimDomain, ClaimSeverity, DOMAIN_LABELS, IncidentClaim } from '../types';
import { reviewLabel, severityOf } from './ui';
import type { ClaimLanguageCode } from './pullLanguages';

/**
 * Filtering, searching and sorting for the Live Claims page.
 *
 * Kept free of React so the rules can be tested on their own
 * (npm run test:filters).
 */

export type LanguageCode = ClaimLanguageCode;
export type ReviewStatus = 'New' | 'Under Review' | 'Resolved' | 'Rejected';
export type SortKey = 'recent' | 'oldest' | 'severity' | 'confidence';

export interface ClaimFilters {
  query: string;
  language: LanguageCode | 'all';
  domain: ClaimDomain | 'all';
  severity: ClaimSeverity | 'all';
  review: ReviewStatus | 'all';
}

export const NO_FILTERS: ClaimFilters = {
  query: '',
  language: 'all',
  domain: 'all',
  severity: 'all',
  review: 'all',
};

export const SEVERITIES: ClaimSeverity[] = ['critical', 'high', 'medium', 'low'];
export const REVIEW_STATUSES: ReviewStatus[] = ['New', 'Under Review', 'Resolved', 'Rejected'];

export const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'recent', label: 'Recently updated' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'severity', label: 'Highest severity' },
  { key: 'confidence', label: 'Highest confidence' },
];

const SEVERITY_RANK: Record<ClaimSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Older claims carry no language tag and were written in English. */
export function claimLanguage(inc: IncidentClaim): LanguageCode {
  return inc.ingestion.language ?? 'en';
}

export function claimDomain(inc: IncidentClaim): ClaimDomain {
  return (inc.category || 'other') as ClaimDomain;
}

export function claimReview(inc: IncidentClaim): ReviewStatus {
  return reviewLabel(inc) as ReviewStatus;
}

const norm = (s: string) => s.normalize('NFC').toLowerCase();

/** Everything a person might type to find a claim, as one lower-cased string. */
export function searchText(inc: IncidentClaim): string {
  return norm(
    [
      inc.claimText,
      inc.title,
      inc.id,
      inc.ingestion.content, // the original post, in its own language
      inc.ingestion.authorHandle,
      inc.ingestion.platform,
      DOMAIN_LABELS[claimDomain(inc)],
      ...(inc.detector?.flaggedKeywords ?? []),
      ...(inc.detector?.manipulationTechniques ?? []),
    ]
      .filter(Boolean)
      .join(' \n '),
  );
}

/** Every word typed must appear somewhere (order and case do not matter). */
export function matchesQuery(inc: IncidentClaim, query: string): boolean {
  const terms = norm(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = searchText(inc);
  return terms.every((t) => haystack.includes(t));
}

/**
 * Does the claim pass every active filter? `skip` leaves one filter out, which is
 * how each filter's own counts are worked out (so choosing "Critical" does not make
 * the other severities show zero).
 */
export function matchesFilters(
  inc: IncidentClaim,
  f: ClaimFilters,
  skip?: keyof ClaimFilters,
): boolean {
  if (skip !== 'query' && !matchesQuery(inc, f.query)) return false;
  if (skip !== 'language' && f.language !== 'all' && claimLanguage(inc) !== f.language) return false;
  if (skip !== 'domain' && f.domain !== 'all' && claimDomain(inc) !== f.domain) return false;
  if (skip !== 'severity' && f.severity !== 'all' && severityOf(inc) !== f.severity) return false;
  if (skip !== 'review' && f.review !== 'all' && claimReview(inc) !== f.review) return false;
  return true;
}

export function applyFilters(incidents: IncidentClaim[], f: ClaimFilters): IncidentClaim[] {
  return incidents.filter((inc) => matchesFilters(inc, f));
}

/** How many claims each value of one filter would show, given all the other filters. */
export function facetCounts<T extends string>(
  incidents: IncidentClaim[],
  f: ClaimFilters,
  facet: Exclude<keyof ClaimFilters, 'query'>,
  valueOf: (inc: IncidentClaim) => T,
): Map<T, number> {
  const counts = new Map<T, number>();
  for (const inc of incidents) {
    if (!matchesFilters(inc, f, facet)) continue;
    const v = valueOf(inc);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

export function hasActiveFilters(f: ClaimFilters): boolean {
  return f.query.trim() !== '' || f.language !== 'all' || f.domain !== 'all' ||
    f.severity !== 'all' || f.review !== 'all';
}

/**
 * Sort a copy. The server returns claims most recently updated first, so that
 * order is the default and the tie-break for every other sort (ties keep it).
 */
export function sortClaims(incidents: IncidentClaim[], key: SortKey): IncidentClaim[] {
  const indexed = incidents.map((inc, i) => ({ inc, i }));
  switch (key) {
    case 'oldest':
      indexed.sort((a, b) => b.i - a.i);
      break;
    case 'severity':
      indexed.sort(
        (a, b) =>
          SEVERITY_RANK[severityOf(b.inc)] - SEVERITY_RANK[severityOf(a.inc)] || a.i - b.i,
      );
      break;
    case 'confidence':
      indexed.sort(
        (a, b) => (b.inc.detector?.confidence ?? -1) - (a.inc.detector?.confidence ?? -1) || a.i - b.i,
      );
      break;
    default:
      return incidents.slice();
  }
  return indexed.map((x) => x.inc);
}
