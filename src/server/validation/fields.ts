import type { FieldName } from '../contract.ts';
export const stringValue = (v: unknown) => (typeof v === 'string' ? v : '');
export const normalizeEmail = (v: unknown) => stringValue(v).trim().toLowerCase();
export const normalizeNickname = (v: unknown) => stringValue(v).normalize('NFC').trim();
export const codePointLength = (s: string) => Array.from(s).length;
export const summary = (errors: object) => '有 ' + Object.keys(errors).length + ' 处需要修改。';
export function validateFields<F extends FieldName>(
  form: FormData,
  fields: readonly F[],
  opts?: { loginPassword?: boolean },
):
  { ok: true; values: Record<F, string> } | { ok: false; fieldErrors: Partial<Record<F, string>> } {
  const values = {} as Record<F, string>,
    fieldErrors: Partial<Record<F, string>> = {};
  for (const f of fields) {
    const raw = form.get(f),
      v =
        f === 'email'
          ? normalizeEmail(raw)
          : f === 'nickname'
            ? normalizeNickname(raw)
            : stringValue(raw);
    values[f] = v;
    const n = codePointLength(v);
    switch (f) {
      case 'email':
        if (n > 254 || !/^\S+$/u.test(v) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
          fieldErrors[f] = '请输入有效的邮箱地址。';
        break;
      case 'nickname':
        if (/[\p{Cc}\u2028\u2029]/u.test(v)) fieldErrors[f] = '昵称不能包含换行或控制字符。';
        else if (n < 2 || n > 32) fieldErrors[f] = '昵称需为 2 到 32 个字。';
        break;
      case 'currentPassword':
        if (!v) fieldErrors[f] = '请输入当前密码。';
        break;
      case 'password':
      case 'newPassword':
        if (f === 'password' && opts?.loginPassword) {
          if (!v) fieldErrors[f] = '请输入密码。';
        } else if (n < 12 || n > 128) fieldErrors[f] = '密码需为 12 到 128 个字符。';
        break;
      case 'confirmPassword':
      case 'confirmNewPassword':
        if (v !== stringValue(form.get(f === 'confirmPassword' ? 'password' : 'newPassword')))
          fieldErrors[f] = '两次输入的密码不一致。';
    }
  }
  return Object.keys(fieldErrors).length ? { ok: false, fieldErrors } : { ok: true, values };
}
