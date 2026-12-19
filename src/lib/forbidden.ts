export interface ForbiddenDetails {
  reason: string;
  role?: string;
  source?: 'page' | 'api';
  resource?: string;
  required?: string;
}

export const FORBIDDEN_EVENT_NAME = 'truthlens:forbidden';
export const FORBIDDEN_STORAGE_KEY = 'truthlens_forbidden_details';

export const PAGE_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  live_claims: 'Live Claims',
  investigation: 'Investigation & Live Panel',
  spread_intelligence: 'Spread Intelligence',
  evidence_review: 'Evidence Review',
  human_review: 'Human Review & Voting',
  counter_narrative: 'Counter-Narrative',
  submit_claim: 'Submit Claim',
  upload_verify: 'Media & File Upload',
  voice_ai: 'Voice AI Assistant',
  pull_live: 'Pull Live Signals',
  profile: 'User Profile',
  admin: 'Admin Panel',
};

export function extractForbiddenMessage(body: unknown, fallback?: string): string {
  const defaultMsg =
    fallback || 'You are not authorized for this role to access this resource or perform this action.';
  if (!body || typeof body !== 'object') return defaultMsg;
  const obj = body as Record<string, unknown>;
  for (const key of ['detail', 'error', 'message']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return defaultMsg;
}

export function saveForbiddenDetails(details: ForbiddenDetails): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(FORBIDDEN_STORAGE_KEY, JSON.stringify(details));
    }
  } catch {
    // ignore storage errors
  }
}

export function loadForbiddenDetails(): ForbiddenDetails | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(FORBIDDEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.reason === 'string') {
      return parsed as ForbiddenDetails;
    }
  } catch {
    // ignore malformed storage
  }
  return null;
}

export function clearForbiddenDetails(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(FORBIDDEN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function notifyForbidden(details: ForbiddenDetails): void {
  saveForbiddenDetails(details);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ForbiddenDetails>(FORBIDDEN_EVENT_NAME, { detail: details }));
  }
}

export async function handleForbiddenResponse(
  res: Response,
  context?: { resource?: string; required?: string; role?: string },
): Promise<boolean> {
  if (res.status !== 403) return false;
  let body: unknown = null;
  try {
    body = await res.clone().json();
  } catch {
    body = null;
  }
  const reason = extractForbiddenMessage(body);
  notifyForbidden({
    source: 'api',
    reason,
    resource: context?.resource || res.url || 'API endpoint',
    required: context?.required,
    role: context?.role,
  });
  return true;
}
