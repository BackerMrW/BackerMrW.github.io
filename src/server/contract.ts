import type { AccountEntry } from '../config/themes.ts';
import type { APIContext } from 'astro';
import type { FeatureManifest } from '../features/registry.ts';

export type Role = 'member' | 'admin';

export interface SessionUser {
  id: string;
  email: string;              // 规范化邮箱，仅本人的 /account 页可展示
  nickname: string;
  role: Role;
  emailVerified: boolean;
  createdAt: Date;
}
export interface SessionInfo { id: string; expiresAt: Date; }

/** Astro 全局对象与 APIContext 都满足此类型；页面里直接传 Astro */
export type PageContext = Pick<APIContext, 'request' | 'url' | 'locals' | 'cookies'>;

export type FieldName =
  | 'nickname' | 'email' | 'password' | 'confirmPassword'
  | 'currentPassword' | 'newPassword' | 'confirmNewPassword';
/** 允许回填的字段：密码类一律不回填 */
export type EchoField = Extract<FieldName, 'nickname' | 'email'>;

export type FailStatus = 400 | 401 | 403 | 429 | 500;

export interface ActionResult<F extends FieldName> {
  ok: false;
  status: FailStatus;
  /** 状态条正文（首句即说明结果），必有 */
  formError: string;
  /** 字段级错误文案；键只会是 F 中的字段 */
  fieldErrors: Partial<Record<F, string>>;
  /** 失败重渲染时回填的值；只含 F ∩ EchoField */
  values: Partial<Record<Extract<F, EchoField>, string>>;
}

export interface Notice {
  tone: 'status' | 'alert';   // 成功 role="status"；失败 role="alert"
  text: string;
  autofocus: boolean;         // 仅 POST 失败重渲染为 true；GET 的 ?notice= 为 false
}

export type PageOutcome<V> =
  | { kind: 'render'; status: 200 | FailStatus; view: V }
  | { kind: 'response'; response: Response }   // 303 跳转等，已含 Location 与 Set-Cookie，页面原样 return
  | { kind: 'notFound' };

interface FormBase {
  csrfToken: string;          // 填入每个表单的 <input type="hidden" name="_csrf">
  next: string | null;        // 已经过 safeNext；非 null 时填入 <input type="hidden" name="next">
}

export type LoginView = FormBase & {
  notice: Notice | null;
  result: ActionResult<'email' | 'password'> | null;
  inviteOnly: boolean;                    // 邀请制时注册链接写「注册需要邀请」
  links: { forgot: string; register: string; resendVerification: string };
};

export type RegisterView = FormBase & (
  | { mode: 'form'; invite: string | null; notice: Notice | null;   // invite 非 null 时填入隐藏字段
      inviteExpiresAtText: string | null;                           // 「2026年12月31日 20:05」；开放注册为 null
      result: ActionResult<'nickname' | 'email' | 'password' | 'confirmPassword'> | null;
      links: { login: string } }
  | { mode: 'sent'; inviteOnly: boolean; links: { resendVerification: string; login: string } }
  // 邀请制且没有可用的邀请；none＝没带邀请，invalid＝用过、过期或不完整。文案在页面里，
  // autofocus 仅 POST 失败时为 true
  | { mode: 'closed'; reason: 'none' | 'invalid'; autofocus: boolean;
      links: { login: string; resendVerification: string } }
);

export type VerifyView = FormBase & (
  | { mode: 'confirm'; token: string }                                        // 有效 token：确认按钮
  | { mode: 'invalid'; notice: Notice; result: ActionResult<'email'> | null } // 失效：状态条＋重发表单，status 400
  | { mode: 'resend'; notice: Notice | null; result: ActionResult<'email'> | null;
      links: { login: string } }                                              // 无 token：重发表单
);

export type ForgotView = FormBase & {
  notice: Notice | null;
  result: ActionResult<'email'> | null;
  links: { login: string };
};

export type ResetView = FormBase & (
  | { mode: 'form'; token: string; notice: Notice | null;
      result: ActionResult<'newPassword' | 'confirmNewPassword'> | null }
  | { mode: 'invalid'; notice: Notice; links: { forgot: string } }            // status 400
);

export interface AccountView {
  csrfToken: string;
  notice: Notice | null;
  user: {
    nickname: string;
    initial: string;                      // 昵称第一个字（按字素切分，字母转大写），头像用
    email: string;
    canInvite: boolean;                   // 管理员且为邀请制：显示「管理邀请」
    createdAtText: string;                // 「2026年12月24日」，Asia/Shanghai
  };
  entries: readonly AccountEntry[];
  sessions: {
    total: number;                        // 未过期的登录总数，含当前
    items: readonly { createdAtText: string; current: boolean }[];   // 当前登录在最前，其余新的在前，最多 5 条
  };
  nicknameForm: { value: string; result: ActionResult<'nickname'> | null };
  passwordForm: { result: ActionResult<'currentPassword' | 'newPassword' | 'confirmNewPassword'> | null };
  features: readonly FeatureManifest[];   // slot === 'account' 且有权限；空数组时不输出任何元素
}

export interface AdminView {
  csrfToken: string;
  notice: Notice | null;
  invites: readonly { id: string; url: string; expiresAtText: string }[] | null;   // 开放注册时为 null
  stats: { registered: number; verified: number; activeSessions: number; failedLogins24h: number };
  recentUsers: readonly {
    nickname: string;
    maskedEmail: string;                  // 「首字符＋***@域名」
    roleLabel: '成员' | '管理员';
    verifiedLabel: '已验证' | '未验证';
    createdAtText: string;                // 「2026年12月24日 21:05」
  }[];
  recentAudit: readonly {
    atText: string;                       // 同上精确到分钟
    eventLabel: string;                   // §7.6 中文名
    userText: string;                     // 关联用户昵称；无关联为「—」
    note: string;                         // 「邮箱摘要 xxxxxxxx」或空串；不含任何邮箱
  }[];
  features: readonly FeatureManifest[];   // slot === 'admin'
}

export interface NavView {
  state: 'guest' | 'member' | 'admin';
  items: readonly { href: string; label: string; current: boolean }[];
  // guest：[]；member：[{ '/', '首页' }, { '/account', '账户' }]；admin：member 的两项 + { '/admin', '管理' }
  logout: { action: '/auth/logout'; csrfToken: string } | null;   // guest 为 null
}
