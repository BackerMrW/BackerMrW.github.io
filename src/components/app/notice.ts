import type { ActionResult, FieldName, Notice } from '../../server/contract.ts';

/**
 * 状态条取值：表单失败重渲染时用 result.formError（role="alert" 并落焦），
 * 否则用后端给出的 notice（GET 的 ?notice= 白名单或失效态）。文案一律来自后端。
 */
export function pickNotice(
  notice: Notice | null | undefined,
  ...results: (ActionResult<FieldName> | null | undefined)[]
): Notice | null {
  if (notice) return notice;
  const failed = results.find((r) => r != null);
  return failed ? { tone: 'alert', text: failed.formError, autofocus: true } : null;
}
