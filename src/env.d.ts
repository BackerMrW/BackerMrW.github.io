/// <reference types="astro/client" />
declare namespace App {
  interface Locals {
    requestId: string;
    user: import('./server/contract').SessionUser | null;
    session: import('./server/contract').SessionInfo | null;
    /** 当前页面所有表单的 _csrf 隐藏字段值；静态页不可读 */
    csrfToken: string;
    /** GET 恒为 true；POST 为来源校验与令牌校验同时通过 */
    csrfValid: boolean;
    /** POST 时由中间件解析的表单；GET 为 null */
    form: FormData | null;
  }
}
