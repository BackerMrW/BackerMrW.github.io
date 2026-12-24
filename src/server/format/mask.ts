export function maskEmail(email: string) {
  return Array.from(email)[0] + '***' + email.slice(email.lastIndexOf('@'));
}
