/**
 * Client-side double-submit CSRF helper for state-changing /api/* requests.
 * Reads the server-issued `tikrit_csrf` cookie (or fetches /api/auth/csrf once)
 * and sends it back in the `X-CSRF-Token` header.
 */

const CSRF_COOKIE_NAME = 'tikrit_csrf';
let cachedToken: string | null = null;
let inflightFetch: Promise<string | null> | null = null;

export const readCsrfCookie = (): string | null => {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === CSRF_COOKIE_NAME) {
      const val = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(val) || null;
      } catch {
        return val || null;
      }
    }
  }
  return null;
};

export const ensureCsrfToken = async (): Promise<string | null> => {
  const fromCookie = readCsrfCookie();
  if (fromCookie) {
    cachedToken = fromCookie;
    return fromCookie;
  }
  if (cachedToken) return cachedToken;
  if (inflightFetch) return inflightFetch;

  inflightFetch = fetch('/api/auth/csrf', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json();
      const token = typeof data?.csrfToken === 'string' ? data.csrfToken : readCsrfCookie();
      if (token) cachedToken = token;
      return token || null;
    })
    .catch(() => null)
    .finally(() => {
      inflightFetch = null;
    });

  return inflightFetch;
};

export const csrfHeaders = async (
  extra: Record<string, string> = {}
): Promise<Record<string, string>> => {
  const token = await ensureCsrfToken();
  return token ? { ...extra, 'X-CSRF-Token': token } : { ...extra };
};
