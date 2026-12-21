/**
 * Salted PBKDF2-SHA-256 password hashing helper using the standard Web Crypto API.
 * Format: pbkdf2_sha256$<iterations>$<saltHex>$<hashHex>
 */

const HASH_PREFIX = 'pbkdf2_sha256';
const DEFAULT_ITERATIONS = 100000;
const SALT_BYTES = 16;
const DERIVED_BITS = 256;

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const hexToBytes = (hex: string): Uint8Array | null => {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return out;
};

const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
};

const derivePbkdf2 = async (
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> => {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_BITS
  );
  return new Uint8Array(derived);
};

export const isHashedPassword = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  return value.startsWith(`${HASH_PREFIX}$`);
};

export const hashPassword = async (plainPassword: string): Promise<string> => {
  const normalized = String(plainPassword ?? '');
  if (!normalized) {
    throw new Error('Password cannot be empty');
  }
  if (isHashedPassword(normalized)) {
    return normalized;
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure Web Crypto API is unavailable in this browser context');
  }
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(normalized, salt, DEFAULT_ITERATIONS);
  return `${HASH_PREFIX}$${DEFAULT_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
};

/**
 * Verifies a plaintext candidate against a stored PBKDF2 hash.
 * For backwards compatibility with existing unmigrated accounts in Firestore,
 * returns { matches, needsRehash } so callers can seamlessly upgrade legacy records on login.
 */
export const verifyPasswordWithMigration = async (
  candidate: string,
  storedValue: string
): Promise<{ matches: boolean; needsRehash: boolean }> => {
  const normCandidate = String(candidate ?? '');
  const normStored = String(storedValue ?? '');
  if (!normCandidate || !normStored) {
    return { matches: false, needsRehash: false };
  }

  if (isHashedPassword(normStored)) {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      return { matches: false, needsRehash: false };
    }
    const parts = normStored.split('$');
    if (parts.length !== 4) {
      return { matches: false, needsRehash: false };
    }
    const iterations = Number(parts[1]);
    const salt = hexToBytes(parts[2]);
    const expectedHash = hexToBytes(parts[3]);
    if (!Number.isFinite(iterations) || iterations < 10000 || !salt || !expectedHash) {
      return { matches: false, needsRehash: false };
    }
    try {
      const actualHash = await derivePbkdf2(normCandidate, salt, iterations);
      const matches = timingSafeEqual(actualHash, expectedHash);
      return { matches, needsRehash: matches && iterations < DEFAULT_ITERATIONS };
    } catch {
      return { matches: false, needsRehash: false };
    }
  }

  // Legacy plaintext record: constant-time compare and flag for immediate upgrade to PBKDF2
  const enc = new TextEncoder();
  const a = enc.encode(normCandidate);
  const b = enc.encode(normStored);
  const matches = a.length === b.length && timingSafeEqual(a, b);
  return { matches, needsRehash: matches };
};
