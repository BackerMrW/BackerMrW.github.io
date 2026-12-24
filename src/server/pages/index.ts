import type {
  AccountView,
  AdminView,
  ForgotView,
  LoginView,
  NavView,
  PageContext,
  PageOutcome,
  RegisterView,
  ResetView,
  VerifyView,
} from '../contract.ts';
import { PATHS } from '../../config/routes.ts';

export async function loginPage(ctx: PageContext): Promise<PageOutcome<LoginView>> {
  return {
    kind: 'render',
    status: 200,
    view: {
      csrfToken: ctx.locals.csrfToken ?? '',
      next: null,
      notice: null,
      result: null,
      links: {
        forgot: PATHS.forgot,
        register: PATHS.register,
        resendVerification: PATHS.verify,
      },
    },
  };
}

export async function registerPage(ctx: PageContext): Promise<PageOutcome<RegisterView>> {
  return {
    kind: 'render',
    status: 200,
    view: {
      mode: 'form',
      csrfToken: ctx.locals.csrfToken ?? '',
      next: null,
      notice: null,
      result: null,
      links: { login: PATHS.login },
    },
  };
}

export async function verifyPage(ctx: PageContext): Promise<PageOutcome<VerifyView>> {
  return {
    kind: 'render',
    status: 200,
    view: {
      mode: 'resend',
      csrfToken: ctx.locals.csrfToken ?? '',
      next: null,
      notice: null,
      result: null,
      links: { login: PATHS.login },
    },
  };
}

export async function forgotPage(ctx: PageContext): Promise<PageOutcome<ForgotView>> {
  return {
    kind: 'render',
    status: 200,
    view: {
      csrfToken: ctx.locals.csrfToken ?? '',
      next: null,
      notice: null,
      result: null,
      links: { login: PATHS.login },
    },
  };
}

export async function resetPage(ctx: PageContext): Promise<PageOutcome<ResetView>> {
  return {
    kind: 'render',
    status: 400,
    view: {
      mode: 'invalid',
      csrfToken: ctx.locals.csrfToken ?? '',
      next: null,
      notice: { tone: 'alert', text: '重置链接已失效或已使用。', autofocus: false },
      links: { forgot: PATHS.forgot },
    },
  };
}

export async function accountPage(ctx: PageContext): Promise<PageOutcome<AccountView>> {
  return {
    kind: 'render',
    status: 200,
    view: {
      csrfToken: ctx.locals.csrfToken ?? '',
      notice: null,
      user: {
        nickname: ctx.locals.user?.nickname ?? '',
        email: ctx.locals.user?.email ?? '',
        roleLabel: ctx.locals.user?.role === 'admin' ? '管理员' : '成员',
        createdAtText: '',
      },
      nicknameForm: { value: ctx.locals.user?.nickname ?? '', result: null },
      passwordForm: { result: null },
      features: [],
    },
  };
}

export async function adminPage(_ctx: PageContext): Promise<PageOutcome<AdminView>> {
  return { kind: 'notFound' };
}

export function navFor(locals: App.Locals, pathname: string): NavView {
  const norm = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (!locals.user) {
    return {
      state: 'guest',
      items: [{ href: PATHS.home, label: '返回首页', current: norm === '/' }],
      logout: null,
    };
  }
  const items: { href: string; label: string; current: boolean }[] = [
    { href: PATHS.account, label: '账户', current: norm === PATHS.account },
  ];
  if (locals.user.role === 'admin') {
    items.push({ href: PATHS.admin, label: '管理', current: norm === PATHS.admin });
  }
  return {
    state: locals.user.role === 'admin' ? 'admin' : 'member',
    items,
    logout: { action: PATHS.logout, csrfToken: locals.csrfToken ?? '' },
  };
}
