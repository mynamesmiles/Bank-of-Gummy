export const MIN_PIN_LENGTH = 6;
export const MAX_PIN_LENGTH = 12;
export const DEFAULT_PBKDF2_ITERATIONS = 150000;
const SALT_BYTES = 16;
const DERIVED_BITS = 256;

const PIN_PATTERN = /^[0-9]{6,12}$/;

export function isValidPinFormat(pin: string): boolean {
  return PIN_PATTERN.test(pin);
}

export function sanitizePinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, MAX_PIN_LENGTH);
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function getSubtleCrypto(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('Secure cryptography (Web Crypto API) requires HTTPS or localhost.');
  }
  return c.subtle;
}

/**
 * Constant-time byte array comparison to avoid trivial timing leakage.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function derivePinHash(
  pin: string,
  saltBase64: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS
): Promise<string> {
  if (!isValidPinFormat(pin)) {
    throw new Error(`PIN must be ${MIN_PIN_LENGTH} to ${MAX_PIN_LENGTH} digits.`);
  }
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = base64ToBytes(saltBase64);
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength
  ) as ArrayBuffer;
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_BITS
  );
  return bytesToBase64(new Uint8Array(bits));
}

export async function hashNewPin(pin: string): Promise<{
  pinHash: string;
  pinSalt: string;
  iterations: number;
}> {
  if (!isValidPinFormat(pin)) {
    throw new Error(`PIN must be ${MIN_PIN_LENGTH} to ${MAX_PIN_LENGTH} digits.`);
  }
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const pinSalt = bytesToBase64(salt);
  const pinHash = await derivePinHash(pin, pinSalt, DEFAULT_PBKDF2_ITERATIONS);
  return {
    pinHash,
    pinSalt,
    iterations: DEFAULT_PBKDF2_ITERATIONS,
  };
}

export async function verifyPinHash(
  pin: string,
  pinHash: string,
  pinSalt: string,
  iterations: number
): Promise<boolean> {
  if (!isValidPinFormat(pin) || !pinHash || !pinSalt || !Number.isFinite(iterations) || iterations < 10000) {
    return false;
  }
  try {
    const computed = await derivePinHash(pin, pinSalt, Math.round(iterations));
    return constantTimeEqual(base64ToBytes(computed), base64ToBytes(pinHash));
  } catch {
    return false;
  }
}

/**
 * Escalating household attempt throttling:
 * - 1..4 failures: no cooldown
 * - 5..7 failures: 60 seconds
 * - 8..9 failures: 5 minutes
 * - 10+ failures: 15 minutes
 */
export function calculateLockoutSeconds(nextFailedAttempts: number): number {
  if (nextFailedAttempts >= 10) return 15 * 60;
  if (nextFailedAttempts >= 8) return 5 * 60;
  if (nextFailedAttempts >= 5) return 60;
  return 0;
}

export function formatLockoutRemaining(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  }
  return `${s}s`;
}
