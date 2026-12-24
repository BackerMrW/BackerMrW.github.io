import { base64url, sign, timingSafeEqual } from './hmac.ts';
export function newCsrfCookieValue() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
export async function signCsrf(secret: string, cookieValue: string, sessionId: string) {
  return base64url(new Uint8Array(await sign(secret, cookieValue + '|' + sessionId)));
}
export async function verifyCsrf(
  secret: string,
  cookieValue: string,
  sessionId: string,
  submitted: unknown,
) {
  return (
    typeof submitted === 'string' &&
    timingSafeEqual(await signCsrf(secret, cookieValue, sessionId), submitted)
  );
}
