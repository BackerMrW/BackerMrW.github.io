import { base64url, timingSafeEqual } from '../security/hmac.ts';
const prefix = '$pbkdf2-sha256$v1$100000$';
export const DUMMY_HASH =
  prefix + 'AAAAAAAAAAAAAAAAAAAAAA$hdWn2Z2YPji1MoW1r05A3cRvbd46WyUHU6YxFtRxMXU';
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 100000, salt },
    key,
    256,
  );
  return prefix + base64url(salt) + '$' + base64url(new Uint8Array(bits));
}
export function hashPassword(password: string) {
  return derive(password, crypto.getRandomValues(new Uint8Array(16)));
}
export function needsRehash(stored: string) {
  return !stored.startsWith(prefix) || !/^[-\w]{22}\$[-\w]{43}$/.test(stored.slice(prefix.length));
}
export async function verifyPassword(stored: string, password: string) {
  if (needsRehash(stored)) return false;
  const encoded = stored
    .slice(prefix.length, prefix.length + 22)
    .replaceAll('-', '+')
    .replaceAll('_', '/');
  return timingSafeEqual(
    await derive(
      password,
      Uint8Array.from(atob(encoded + '=='), (v) => v.charCodeAt(0)),
    ),
    stored,
  );
}
