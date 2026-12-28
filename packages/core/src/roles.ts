import type { AdminRole, UserRole } from './types.js';

export type AccountRole = UserRole | 'super_admin';

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  member: '普通成员',
  relay: '中继台专用账户',
  admin: '普通管理员',
};

export const ACCOUNT_ROLE_LABELS: Record<AccountRole, string> = {
  super_admin: '超级管理员',
  admin: '普通管理员',
  relay: '中继台专用账户',
  member: '普通成员',
};

export const USER_ASSIGNABLE_ROLES: UserRole[] = ['member', 'relay', 'admin'];

export function isUserRole(value: unknown): value is UserRole {
  return value === 'member' || value === 'relay' || value === 'admin';
}

export function accountRoleLabel(role: unknown): string {
  if (role === 'super_admin' || role === 'super') return ACCOUNT_ROLE_LABELS.super_admin;
  if (role === 'admin') return ACCOUNT_ROLE_LABELS.admin;
  if (role === 'relay') return ACCOUNT_ROLE_LABELS.relay;
  if (role === 'member') return ACCOUNT_ROLE_LABELS.member;
  return '普通成员';
}

export function userRoleLabel(role: unknown): string {
  return accountRoleLabel(role);
}

/** The built-in console admin is the only super admin; normal admin logins use this role. */
export function adminRoleOf(role: AdminRole | undefined | null): AdminRole {
  return role === 'admin' ? 'admin' : 'super';
}
