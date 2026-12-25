// Verifies the ID tokens that Google's sign-in button hands to the browser.
// https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
import { createPublicKey } from 'node:crypto';
import jwt from 'jsonwebtoken';

const KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const KEYS_TIMEOUT_MS = 5_000;
const DEFAULT_KEYS_TTL_S = 60 * 60;
// How soon a token with an unknown key may trigger another download.
const MIN_REFETCH_MS = 60 * 1000;

let cache = { keys: new Map(), fetchedAt: 0, expires: 0 };

export function clearGoogleKeys() {
  cache = { keys: new Map(), fetchedAt: 0, expires: 0 };
}

async function signingKey(kid, fetchImpl) {
  const now = Date.now();
  const isStale = now >= cache.expires;
  const isUnknown =
    !cache.keys.has(kid) && now - cache.fetchedAt > MIN_REFETCH_MS;

  if (isStale || isUnknown) {
    const response = await fetchImpl(KEYS_URL, {
      signal: AbortSignal.timeout(KEYS_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Google's signing keys failed (${response.status})`);
    }
    const { keys } = await response.json();
    // Google rotates its keys and says in this header when to look again.
    const maxAge = response.headers
      .get('cache-control')
      ?.match(/max-age=(\d+)/)?.[1];
    cache = {
      keys: new Map(
        keys.map((jwk) => [
          jwk.kid,
          createPublicKey({ key: jwk, format: 'jwk' }),
        ])
      ),
      fetchedAt: now,
      expires: now + Number(maxAge ?? DEFAULT_KEYS_TTL_S) * 1000,
    };
  }
  return cache.keys.get(kid);
}

// Resolves to { googleId, email }, or null when the token isn't a valid one
// for this app. Rejects only when Google's keys can't be reached.
export async function verifyGoogleToken(
  token,
  { clientId, fetchImpl = fetch }
) {
  const kid = jwt.decode(token, { complete: true })?.header?.kid;
  if (!kid) return null;
  const key = await signingKey(kid, fetchImpl);
  if (!key) return null;

  try {
    const payload = jwt.verify(token, key, {
      algorithms: ['RS256'],
      audience: clientId,
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
    });
    if (!payload.sub || !payload.email || payload.email_verified !== true) {
      return null;
    }
    return { googleId: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}
