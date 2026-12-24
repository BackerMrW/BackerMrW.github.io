import type { SessionUser } from '../server/contract.ts';
import { can, type Permission } from '../server/rbac/policy.ts';

export type FeatureSlot = 'account' | 'admin';
export interface FeatureProps { user: SessionUser; csrfToken: string; }
/** 一个 .astro 组件的默认导出 */
export type FeatureComponent = (props: FeatureProps) => unknown;
export interface FeatureManifest {
  id: string;                 // kebab-case，全局唯一
  slot: FeatureSlot;
  title: string;              // 区块 <h2>
  component: FeatureComponent;
  enabled: boolean;
  permission: Permission;
}
/** MVP 为空数组；新功能在 src/features/<id>/manifest.ts 导出后在此追加 import */
export const FEATURES: readonly FeatureManifest[] = [];
/** enabled 为真、slot 匹配且 can(user, permission) 的条目，保持数组顺序 */
export function featuresFor(slot: FeatureSlot, user: SessionUser): readonly FeatureManifest[] {
  return FEATURES.filter((f) => f.enabled && f.slot === slot && can(user, f.permission));
}
