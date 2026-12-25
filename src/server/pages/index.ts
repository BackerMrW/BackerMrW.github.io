import { accountEntries } from '../../config/themes.ts';
import type {
  PageContext,
  PageOutcome,
  LoginView,
  RegisterView,
  VerifyView,
  ForgotView,
  ResetView,
  AccountView,
  AdminView,
  NavView,
  Notice,
  FailStatus,
  Role,
} from '../contract.ts';
import { safeNext, withNext, PATHS, matchRoute } from '../../config/routes.ts';
import {
  submit,
  redirect,
  expired,
  invalidVerify,
  invalidReset,
  invalidInvite,
} from './actions.ts';
import { noticeFor } from './notices.ts';
import { getEnv } from '../platform/env.ts';
import { lookup } from '../auth/tokens.ts';
import { createInvite, inviteExpiry, listInvites, revokeInvite } from '../auth/invites.ts';
import { stringValue } from '../validation/fields.ts';
import { formatDate, formatDateTime } from '../format/date.ts';
import { maskEmail } from '../format/mask.ts';
import { featuresFor } from '../../features/registry.ts';
import { can } from '../rbac/policy.ts';
import { cleanup } from '../audit/audit.ts';
import { AUDIT_EVENT_LABELS, type AuditEvent } from '../audit/events.ts';
const alert = (text: string, autofocus = true): Notice => ({ text, tone: 'alert', autofocus });
const render = <T>(view: T, status: 200 | FailStatus = 200) => ({
  kind: 'render' as const,
  view,
  status,
});
function base(ctx: PageContext) {
  const { form, csrfToken } = ctx.locals,
    params = form ?? ctx.url.searchParams;
  const next = safeNext(params.get('next'));
  return {
    common: { csrfToken, next },
    form,
    notice: form ? null : ctx.url.searchParams.get('notice'),
    token: stringValue(params.get('token')),
    login: withNext(PATHS.login, next),
  };
}
export async function loginPage(ctx: PageContext): Promise<PageOutcome<LoginView>> {
  const { common, form, notice } = base(ctx);
  const result = form ? await submit(ctx, 'login') : null;
  if (result && 'kind' in result) return result;
  return render<LoginView>(
    {
      ...common,
      notice: result ? alert(result.formError) : noticeFor('login', notice),
      result,
      inviteOnly: getEnv().REGISTRATION === 'invite',
      links: {
        forgot: withNext(PATHS.forgot, common.next),
        register: withNext(PATHS.register, common.next),
        resendVerification: PATHS.verify,
      },
    },
    result?.status,
  );
}
export async function registerPage(ctx: PageContext): Promise<PageOutcome<RegisterView>> {
  const { common, form, notice, login } = base(ctx);
  const env = getEnv(),
    inviteOnly = env.REGISTRATION === 'invite',
    links = { login, resendVerification: PATHS.verify };
  if (notice === 'sent')
    return render<RegisterView>({ ...common, mode: 'sent', inviteOnly, links });
  // 参数存在但为空，多半是链接没复制完整，算失效
  const raw = inviteOnly ? (form ?? ctx.url.searchParams).get('invite') : null,
    invite = raw === null ? null : stringValue(raw);
  const closed = (reason: 'none' | 'invalid') =>
    render<RegisterView>(
      { ...common, mode: 'closed', reason, autofocus: !!form, links },
      reason === 'none' && !form ? 200 : 400,
    );
  if (inviteOnly && invite === null) return closed('none');
  const expiry = invite !== null ? await inviteExpiry(env, invite) : null;
  if (inviteOnly && expiry === null) return closed('invalid');
  const result = form ? await submit(ctx, 'register') : null;
  if (result && 'kind' in result) return result;
  if (result?.formError === invalidInvite) return closed('invalid');
  return render<RegisterView>(
    {
      ...common,
      mode: 'form',
      invite,
      inviteExpiresAtText: expiry === null ? null : formatDateTime(new Date(expiry)),
      notice: result ? alert(result.formError) : null,
      result,
      links: { login },
    },
    result?.status,
  );
}
export async function forgotPage(ctx: PageContext): Promise<PageOutcome<ForgotView>> {
  const { common, form, notice, login } = base(ctx);
  const result = form ? await submit(ctx, 'forgot') : null;
  if (result && 'kind' in result) return result;
  return render<ForgotView>(
    {
      ...common,
      notice: result ? alert(result.formError) : noticeFor('forgot', notice),
      result,
      links: { login },
    },
    result?.status,
  );
}
export async function verifyPage(ctx: PageContext): Promise<PageOutcome<VerifyView>> {
  const { common, form, notice, login, token } = base(ctx);
  if (!form && ctx.url.searchParams.has('token')) {
    if (await lookup(getEnv().DB, token, 'verify_email'))
      return render<VerifyView>({ ...common, mode: 'confirm', token });
    return render<VerifyView>(
      { ...common, mode: 'invalid', notice: alert(invalidVerify, false), result: null },
      400,
    );
  }
  if (!form && ctx.locals.user?.emailVerified) return redirect(PATHS.account);
  const intent = form?.get('intent');
  const result = form
    ? await submit(ctx, intent === 'confirm' || intent === 'resend' ? intent : null)
    : null;
  if (result && 'kind' in result) return result;
  if (result && intent === 'confirm')
    return render<VerifyView>(
      { ...common, mode: 'invalid', notice: alert(result.formError), result },
      result.status,
    );
  return render<VerifyView>(
    {
      ...common,
      mode: 'resend',
      notice: result ? alert(result.formError) : noticeFor('verify', notice),
      result,
      links: { login },
    },
    result?.status,
  );
}
export async function resetPage(ctx: PageContext): Promise<PageOutcome<ResetView>> {
  const { common, form, token } = base(ctx);
  if (!form && !ctx.url.searchParams.has('token')) return redirect(PATHS.forgot);
  const result = form ? await submit(ctx, 'reset') : null;
  if (result && 'kind' in result) return result;
  if (
    result?.formError === invalidReset ||
    (!form && !(await lookup(getEnv().DB, token, 'reset_password')))
  )
    return render<ResetView>(
      {
        ...common,
        mode: 'invalid',
        notice: alert(invalidReset, !!form),
        links: { forgot: PATHS.forgot },
      },
      400,
    );
  return render<ResetView>(
    { ...common, mode: 'form', token, notice: result ? alert(result.formError) : null, result },
    result?.status,
  );
}
const roleLabel = (role: Role) => (role === 'admin' ? '管理员' : '成员');
export async function accountPage(ctx: PageContext): Promise<PageOutcome<AccountView>> {
  const { form, notice } = base(ctx),
    { user, csrfToken } = ctx.locals;
  if (!user) return redirect('/auth/login?next=%2Faccount');
  const intent = form?.get('intent');
  const result = form
    ? await submit(
        ctx,
        intent === 'nickname' || intent === 'password' || intent === 'logout_others'
          ? intent
          : null,
      )
    : null;
  if (result && 'kind' in result) return result;
  const env = getEnv();
  const { results } = await env.DB
    .prepare(
      `SELECT created_at,id=? AS is_current,count(*) OVER () AS total
FROM sessions WHERE user_id=? AND expires_at>?
ORDER BY is_current DESC,created_at DESC,rowid DESC LIMIT 5`,
    )
    .bind(ctx.locals.session!.id, user.id, Date.now())
    .all<{ created_at: number; is_current: number; total: number }>();
  // 刚通过鉴权就被别处退出
  if (!results[0]?.is_current) return redirect(withNext(PATHS.login, PATHS.account));
  return render<AccountView>(
    {
      csrfToken,
      user: {
        nickname: user.nickname,
        email: user.email,
        initial:
          new Intl.Segmenter().segment(user.nickname).containing(0)?.segment.toLocaleUpperCase() ??
          '',
        canInvite: env.REGISTRATION === 'invite' && can(user, 'admin:view'),
        createdAtText: formatDate(user.createdAt),
      },
      notice: result ? alert(result.formError) : noticeFor('account', notice),
      entries: accountEntries(),
      sessions: {
        total: results[0]?.total ?? 0,
        items: results.map((row) => ({
          createdAtText: formatDateTime(new Date(row.created_at)),
          current: !!row.is_current,
        })),
      },
      nicknameForm: {
        value: result?.values.nickname ?? user.nickname,
        result: intent === 'password' || intent === 'logout_others' ? null : result,
      },
      passwordForm: { result: intent === 'password' ? result : null },
      features: featuresFor('account', user),
    },
    result?.status,
  );
}
export async function adminPage(ctx: PageContext): Promise<PageOutcome<AdminView>> {
  const { user, csrfToken, csrfValid } = ctx.locals,
    { form, notice } = base(ctx);
  if (!user || !can(user, 'admin:view')) return { kind: 'notFound' };
  const env = getEnv(),
    db = env.DB,
    now = Date.now();
  if (form && csrfValid) {
    const intent = form.get('intent');
    if (intent === 'invite_create') {
      await createInvite(env, user.id);
      return redirect('/admin?notice=invite_created');
    }
    if (intent === 'invite_revoke') {
      await revokeInvite(env, stringValue(form.get('invite')));
      return redirect('/admin?notice=invite_revoked');
    }
  }
  cleanup(db);
  const stats = await db
    .prepare(
      `SELECT count(*) AS registered,count(*) FILTER(WHERE email_verified=1) AS verified,
(SELECT count(*) FROM sessions WHERE expires_at>?) AS activeSessions,
(SELECT count(*) FROM audit_logs WHERE event='login_failed' AND at>=?) AS failedLogins24h FROM users`,
    )
    .bind(now, now - 86400000)
    .first<AdminView['stats']>();
  if (!stats) throw new Error('Stats');
  const users = await db
    .prepare(
      'SELECT name,email,role,email_verified,created_at FROM users ORDER BY created_at DESC,rowid DESC LIMIT 20',
    )
    .all<{ name: string; email: string; role: Role; email_verified: number; created_at: number }>();
  const audit = await db
    .prepare(
      'SELECT a.at,a.event,a.email_hash,u.name FROM audit_logs a LEFT JOIN users u ON u.id=coalesce(a.target_user_id,a.actor_user_id) ORDER BY a.at DESC,a.id DESC LIMIT 20',
    )
    .all<{ at: number; event: AuditEvent; email_hash: string | null; name: string | null }>();
  const view: AdminView = {
    csrfToken,
    notice: form ? alert(expired) : noticeFor('admin', notice),
    invites:
      env.REGISTRATION === 'invite'
        ? (await listInvites(env)).map((i) => ({
            id: i.id,
            url: i.url,
            expiresAtText: formatDateTime(new Date(i.expiresAt)),
          }))
        : null,
    stats,
    features: featuresFor('admin', user),
    recentUsers: users.results.map((u) => ({
      nickname: u.name,
      maskedEmail: maskEmail(u.email),
      roleLabel: roleLabel(u.role),
      verifiedLabel: u.email_verified ? '已验证' : '未验证',
      createdAtText: formatDateTime(new Date(u.created_at)),
    })),
    recentAudit: audit.results.map((a) => ({
      atText: formatDateTime(new Date(a.at)),
      eventLabel: AUDIT_EVENT_LABELS[a.event],
      userText: a.name ?? '—',
      note: a.email_hash ? '邮箱摘要 ' + a.email_hash.slice(0, 8) : '',
    })),
  };
  return render(view, form ? (csrfValid ? 400 : 403) : 200);
}
export function navFor(locals: App.Locals, pathname: string): NavView {
  const { user, csrfToken } = locals;
  const item = (href: string, label: string) => ({
    href,
    label,
    current: matchRoute(pathname)?.path === href,
  });
  const items = user ? [item(PATHS.home, '首页'), item(PATHS.account, '账户')] : [];
  if (can(user, 'admin:view')) items.push(item(PATHS.admin, '管理'));
  return {
    state: user?.role ?? 'guest',
    items,
    logout: user ? { action: PATHS.logout, csrfToken } : null,
  };
}
