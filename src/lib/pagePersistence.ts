import type { MainAppPage } from '../types';

export const PAGE_STORAGE_KEY = 'truthlens_active_page';
export const INCIDENT_STORAGE_KEY = 'truthlens_active_incident';
export const VOICE_OPEN_STORAGE_KEY = 'truthlens_voice_open';

const VALID_PAGES: ReadonlySet<MainAppPage> = new Set<MainAppPage>([
  'home',
  'auth',
  'role_select',
  'profile',
  'admin',
  'dashboard',
  'live_claims',
  'upload_verify',
  'investigation',
  'spread_intelligence',
  'evidence_review',
  'human_review',
  'counter_narrative',
  'forbidden',
]);

const INCIDENT_SCOPED_PAGES: ReadonlySet<MainAppPage> = new Set<MainAppPage>([
  'investigation',
  'spread_intelligence',
  'counter_narrative',
]);

export function isValidPage(value: unknown): value is MainAppPage {
  return typeof value === 'string' && VALID_PAGES.has(value as MainAppPage);
}

export function buildHashForPage(page: MainAppPage, incidentId?: string): string {
  if (page === 'home') return '#/';
  if (incidentId && INCIDENT_SCOPED_PAGES.has(page)) {
    return `#/${page}?claim=${encodeURIComponent(incidentId)}`;
  }
  return `#/${page}`;
}

export function parseHashRoute(hash: string): { page: MainAppPage | null; incidentId: string } {
  const clean = String(hash || '').replace(/^#\/?/, '').trim();
  if (!clean) return { page: null, incidentId: '' };

  const [rawPath, rawQuery = ''] = clean.split('?');
  const pageCandidate = rawPath.replace(/\/+$/, '');
  const page = isValidPage(pageCandidate) ? pageCandidate : null;

  let incidentId = '';
  if (rawQuery) {
    try {
      incidentId = new URLSearchParams(rawQuery).get('claim')?.trim() || '';
    } catch {
      incidentId = '';
    }
  }
  return { page, incidentId };
}

export function loadPersistedNavigation(
  hash: string,
  storage: Pick<Storage, 'getItem'> | null | undefined,
): { page: MainAppPage; incidentId: string } {
  const fromHash = parseHashRoute(hash);
  let storedPage: MainAppPage | null = null;
  let storedIncident = '';

  try {
    const rawPage = storage?.getItem(PAGE_STORAGE_KEY) || '';
    if (isValidPage(rawPage)) storedPage = rawPage;
    storedIncident = storage?.getItem(INCIDENT_STORAGE_KEY)?.trim() || '';
  } catch {
    // ignore blocked storage
  }

  return {
    page: fromHash.page ?? storedPage ?? 'home',
    incidentId: fromHash.incidentId || storedIncident,
  };
}

export function savePersistedNavigation(
  page: MainAppPage,
  incidentId: string,
  storage: Pick<Storage, 'setItem'> | null | undefined,
): void {
  try {
    storage?.setItem(PAGE_STORAGE_KEY, page);
    if (incidentId) {
      storage?.setItem(INCIDENT_STORAGE_KEY, incidentId);
    }
  } catch {
    // ignore blocked storage
  }
}

export function clearPersistedNavigation(
  storage: Pick<Storage, 'removeItem'> | null | undefined,
): void {
  try {
    storage?.removeItem(PAGE_STORAGE_KEY);
    storage?.removeItem(INCIDENT_STORAGE_KEY);
    storage?.removeItem(VOICE_OPEN_STORAGE_KEY);
  } catch {
    // ignore blocked storage
  }
}
