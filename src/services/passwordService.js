import crypto from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(crypto.scrypt);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

const LEGACY_SHA256_REGEX = /^[a-f0-9]{64}$/i;

/**
 * Hashes a plaintext password using salted scrypt (memory-hard KDF).
 * Format: scrypt$N$r$p$saltHex$derivedKeyHex (~179 chars, fits VARCHAR(255)).
 *
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password is required for hashing.');
  }
  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored scrypt$ or legacy SHA-256 hash.
 * Uses constant-time comparison and flags legacy hashes for transparent rehash.
 *
 * @param {string} password
 * @param {string} storedHash
 * @returns {Promise<{ valid: boolean, needsRehash: boolean }>}
 */
export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash) {
    return { valid: false, needsRehash: false };
  }

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) {
      return { valid: false, needsRehash: false };
    }
    const n = parseInt(parts[1], 10);
    const r = parseInt(parts[2], 10);
    const p = parseInt(parts[3], 10);
    const salt = parts[4];
    const expectedHex = parts[5];

    if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !expectedHex) {
      return { valid: false, needsRehash: false };
    }

    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const derivedBuf = await scryptAsync(password, salt, expectedBuf.length, {
      N: n,
      r,
      p,
      maxmem: 64 * 1024 * 1024,
    });

    if (derivedBuf.length !== expectedBuf.length) {
      return { valid: false, needsRehash: false };
    }
    const valid = crypto.timingSafeEqual(derivedBuf, expectedBuf);
    return { valid, needsRehash: false };
  }

  if (LEGACY_SHA256_REGEX.test(storedHash)) {
    const legacyHex = crypto.createHash('sha256').update(password).digest('hex');
    const a = Buffer.from(legacyHex, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    return { valid, needsRehash: valid };
  }

  return { valid: false, needsRehash: false };
}

export default {
  hashPassword,
  verifyPassword,
};
