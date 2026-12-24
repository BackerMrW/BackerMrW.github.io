import type { Role, SessionUser } from '../contract.ts';

export type Permission = 'account:view' | 'account:update' | 'admin:view';

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  member: ['account:view', 'account:update'],
  admin: ['account:view', 'account:update', 'admin:view'],
};

export function can(user: Pick<SessionUser, 'role'> | null, perm: Permission): boolean {
  if (!user) return false;
  return ROLE_PERMISSIONS[user.role].includes(perm);
}
