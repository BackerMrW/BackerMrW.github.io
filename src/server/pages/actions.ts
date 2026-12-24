import { APIError } from 'better-auth/api';
import { createAuth } from '../auth/auth.ts';
import { hashPassword, verifyPassword, needsRehash } from '../auth/password.ts';
import { issue, lookup } from '../auth/tokens.ts';
import { claimInvite, linkInvite, releaseInvite } from '../auth/invites.ts';
import { getEnv, runInBackground, isHttpsOrigin } from '../platform/env.ts';
import { createMailer, type MailMessage } from '../mail/mailer.ts';
import { alreadyRegisteredMail, verifyEmailMail, resetPasswordMail } from '../mail/templates.ts';
import { maskEmail } from '../format/mask.ts';
import { cleanup, writeAudit } from '../audit/audit.ts';
import { limited, type Action } from '../security/ratelimit.ts';
import { hmacHex } from '../security/hmac.ts';
import {
  normalizeEmail,
  normalizeNickname,
  stringValue,
  validateFields,
  summary,
  codePointLength,
} from '../validation/fields.ts';
import { safeNext, withNext, DEFAULT_AFTER_LOGIN } from '../../config/routes.ts';
import type { PageContext, FieldName, ActionResult, FailStatus } from '../contract.ts';

const fields = {
  login: ['email', 'password'],
  register: ['nickname', 'email', 'password', 'confirmPassword'],
  forgot: ['email'],
  resend: ['email'],
  confirm: [],
  reset: ['newPassword', 'confirmNewPassword'],
  password: ['currentPassword', 'newPassword', 'confirmNewPassword'],
  nickname: ['nickname'],
  logout_others: [],
} as const;
const UPDATE_PASSWORD =
  "UPDATE accounts SET password=?,updated_at=? WHERE user_id=? AND provider_id='credential'";
const DELETE_RESET_TOKENS =
  "DELETE FROM auth_tokens WHERE user_id=? AND purpose='reset_password' AND consumed_at IS NULL";
type Intent = keyof typeof fields;
type Failure = ActionResult<FieldName>;
export function redirect(location: string, cookies: string[] = []) {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return { kind: 'response' as const, response: new Response(null, { status: 303, headers }) };
}
export const expired = '页面已过期，请重新提交。';
export const invalidVerify =
  '验证链接不能用了。它可能已经用过，或者超过了 24 小时。可以在下面重新发送。';
export const invalidReset = '重置链接不能用了。它可能已经用过，或者超过了 30 分钟。';
/** 只用来认出「邀请不可用」，注册页据此换成专门的说明 */
export const invalidInvite = '邀请链接不能用了。';
export async function submit(
  ctx: PageContext,
  intent: Intent | null,
): Promise<Failure | ReturnType<typeof redirect>> {
  const { locals, request } = ctx,
    form = locals.form!;
  const email = normalizeEmail(form.get('email')),
    nickname = normalizeNickname(form.get('nickname'));
  const values: Failure['values'] = {};
  if (intent && fields[intent].some((f) => f === 'email')) values.email = email;
  if (intent === 'register' || intent === 'nickname') values.nickname = nickname;
  const fail = (
    status: FailStatus,
    formError: string,
    fieldErrors: Failure['fieldErrors'] = {},
  ): Failure => ({ ok: false, status, formError, fieldErrors, values });
  if (!locals.csrfValid) return fail(403, expired);
  if (!intent) return fail(400, expired);
  try {
    const env = getEnv(),
      db = env.DB,
      origin = env.SITE_ORIGIN;
    const next = safeNext(form.get('next')),
      token = stringValue(form.get('token'));
    if (intent === 'confirm') {
      const id = await lookup(db, token, 'verify_email', true);
      if (!id) return fail(400, invalidVerify);
      await db
        .prepare('UPDATE users SET email_verified=1,updated_at=? WHERE id=?')
        .bind(Date.now(), id)
        .run();
      await writeAudit(db, { event: 'email_verified', targetUserId: id });
      return redirect(
        locals.user ? '/account?notice=verified' : withNext('/auth/login?notice=verified', next),
      );
    }
    if (intent === 'register') cleanup(db);
    const ip =
      request.headers.get(env.TEST_HOOKS === '1' ? 'x-test-ip' : 'cf-connecting-ip') ?? 'unknown';
    const ipHash = await hmacHex(env.IP_SALT, ip),
      emailHash = await hmacHex(env.EMAIL_SALT, email);
    const action: Action = intent;
    const user = locals.user?.id;
    async function blocked(dim: 'ip' | 'user' | 'email', subject: string) {
      if (!(await limited(db, action, dim, subject, action === 'login' && dim === 'email')))
        return false;
      await writeAudit(db, {
        event: 'rate_limited',
        meta: { action },
        ipHash,
        emailHash: dim === 'email' ? emailHash : null,
        actorUserId: dim === 'user' ? user : null,
      });
      return true;
    }
    const byUser = intent === 'logout_others' || intent === 'password' || intent === 'nickname';
    if (
      (await (byUser ? blocked('user', user!) : blocked('ip', ipHash))) ||
      (intent === 'login' && (await blocked('email', emailHash)))
    )
      return fail(429, '操作过于频繁，请稍后再试。');
    const valid = validateFields<FieldName>(form, fields[intent], {
      loginPassword: intent === 'login',
    });
    if (!valid.ok) return fail(400, summary(valid.fieldErrors), valid.fieldErrors);
    const { password, currentPassword, newPassword } = valid.values;
    const credential = (id: string) =>
      db
        .prepare("SELECT password FROM accounts WHERE user_id=? AND provider_id='credential'")
        .bind(id)
        .first<string>('password');
    const update = (id: string, hash: string) =>
      db.prepare(UPDATE_PASSWORD).bind(hash, Date.now(), id);
    // 两处同时提交时，先执行的可能已让这次登录失效；失效后这些语句都不生效，否则两边都会退出
    async function whileLoggedIn(...statements: [query: string, ...values: unknown[]][]) {
      const alive = 'SELECT 1 FROM sessions WHERE id=? AND expires_at>?',
        self = [locals.session!.id, Date.now()];
      const results = await db.batch([
        ...statements.map(([query, ...values]) =>
          db.prepare(`${query} AND EXISTS(${alive})`).bind(...values, ...self),
        ),
        db.prepare(alive).bind(...self),
      ]);
      return results.at(-1)!.results.length > 0;
    }
    const deleteOthers = [
      'DELETE FROM sessions WHERE user_id=? AND id<>?',
      user,
      locals.session?.id,
    ] as [string, ...unknown[]];
    const loggedOut = () => redirect(withNext('/auth/login', '/account'));
    switch (intent) {
      case 'logout_others':
        if (!(await whileLoggedIn(deleteOthers))) return loggedOut();
        await writeAudit(db, {
          event: 'logged_out',
          actorUserId: user,
          ipHash,
          meta: { scope: 'others' },
        });
        return redirect('/account?notice=others_logged_out');
      case 'nickname':
        await db
          .prepare('UPDATE users SET name=?,updated_at=? WHERE id=?')
          .bind(nickname, Date.now(), user!)
          .run();
        await writeAudit(db, { event: 'nickname_changed', actorUserId: user, ipHash });
        return redirect('/account?notice=nickname_updated');
      case 'password': {
        const stored = await credential(user!);
        if (!stored || !(await verifyPassword(stored, currentPassword)))
          return fail(401, '当前密码不正确。', { currentPassword: '当前密码不正确。' });
        const hash = await hashPassword(newPassword);
        const changed = await whileLoggedIn(
          [UPDATE_PASSWORD, hash, Date.now(), user],
          deleteOthers,
          [DELETE_RESET_TOKENS, user],
        );
        if (!changed) return loggedOut();
        await writeAudit(db, { event: 'password_changed', actorUserId: user, ipHash });
        return redirect('/account?notice=password_updated');
      }
      case 'reset': {
        const id = await lookup(db, token, 'reset_password', true);
        if (!id) return fail(400, invalidReset);
        await db.batch([
          update(id, await hashPassword(newPassword)),
          db
            .prepare('UPDATE users SET email_verified=1,updated_at=? WHERE id=?')
            .bind(Date.now(), id),
          db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
          db.prepare(DELETE_RESET_TOKENS).bind(id),
        ]);
        await writeAudit(db, { event: 'password_reset', targetUserId: id, ipHash });
        const secure = isHttpsOrigin(origin);
        return redirect('/auth/login?notice=password_reset', [
          (secure ? '__Secure-' : '') +
            'bmw.session_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax' +
            (secure ? '; Secure' : ''),
        ]);
      }
      case 'login': {
        if (codePointLength(password) <= 128) {
          try {
            const out = await createAuth(env).api.signInEmail({
              body: { email, password },
              headers: request.headers,
              returnHeaders: true,
            });
            const id = out.response.user.id,
              stored = await credential(id);
            if (stored && needsRehash(stored)) await update(id, await hashPassword(password)).run();
            await writeAudit(db, { event: 'login_succeeded', actorUserId: id, ipHash });
            return redirect(next ?? DEFAULT_AFTER_LOGIN, out.headers.getSetCookie());
          } catch (e) {
            if (!(e instanceof APIError)) throw e;
            if (e.body?.code === 'EMAIL_NOT_VERIFIED') {
              await writeAudit(db, {
                event: 'login_failed',
                emailHash,
                meta: { reason: 'unverified' },
              });
              return fail(403, '邮箱尚未验证。请先打开验证邮件中的链接，或重新发送验证邮件。');
            }
            if (!['INVALID_EMAIL_OR_PASSWORD', 'INVALID_EMAIL'].includes(e.body?.code ?? ''))
              throw e;
          }
        }
        await limited(db, 'login', 'email', emailHash);
        await writeAudit(db, { event: 'login_failed', emailHash });
        return fail(401, '邮箱或密码不正确。');
      }
    }
    const sent = redirect(
      intent === 'resend'
        ? '/auth/verify?notice=sent'
        : withNext('/auth/' + intent + '?notice=sent', next),
    );
    if (intent === 'forgot') await writeAudit(db, { event: 'reset_requested', emailHash });
    if (await blocked('email', emailHash)) return sent;
    const find = () =>
      db
        .prepare('SELECT id,email_verified FROM users WHERE email=?')
        .bind(email)
        .first<{ id: string; email_verified: number }>();
    let row = await find();
    function send(msg: Omit<MailMessage, 'to'>) {
      runInBackground(
        createMailer(env)
          .send({ ...msg, to: email })
          .catch(() => console.error(locals.requestId, maskEmail(email))),
      );
    }
    if (intent === 'register') {
      // 邮箱是否已注册都会用掉邀请，否则拿着链接就能试出谁注册过
      const byInvite = env.REGISTRATION === 'invite';
      const invite = byInvite ? await claimInvite(env, form.get('invite')) : null;
      if (byInvite && !invite) return fail(400, invalidInvite);
      if (row) await hashPassword(password);
      else {
        try {
          await createAuth(env).api.signUpEmail({ body: { email, password, name: nickname } });
        } catch (error) {
          if (invite) await releaseInvite(env, invite);
          if (error instanceof APIError && error.body?.code === 'INVALID_EMAIL')
            return fail(400, summary({ email }), { email: '请输入有效的邮箱地址。' });
          throw error;
        }
      }
      const existing = !!row;
      row ??= await find();
      if (!row) throw new Error('Registration');
      if (invite) await linkInvite(env, invite, row.id);
      await writeAudit(db, {
        event: existing ? 'register_existing' : 'user_registered',
        targetUserId: row.id,
        ipHash,
      });
      if (row.email_verified)
        send(alreadyRegisteredMail(origin + '/auth/login', origin + '/auth/forgot'));
    }
    if (row) {
      if (intent === 'forgot')
        send(
          resetPasswordMail(
            origin + '/auth/reset?token=' + (await issue(db, row.id, 'reset_password')),
          ),
        );
      else if (!row.email_verified) {
        send(
          verifyEmailMail(
            origin + '/auth/verify?token=' + (await issue(db, row.id, 'verify_email')),
          ),
        );
        await writeAudit(db, { event: 'verify_sent', targetUserId: row.id, ipHash });
      }
    }
    return sent;
  } catch (e) {
    console.error(locals.requestId, e instanceof Error ? e.name : 'Error');
    return fail(500, '服务暂时不可用，请稍后重试。');
  }
}
