import type { WorkspaceRole } from '@/generated/prisma/enums';

export const roles = ['OWNER', 'ADMIN', 'MANAGER', 'EDITOR', 'ANALYST', 'VIEWER'] as const;
export const assignable = roles.slice(1);
const all = roles;
const admins = ['OWNER', 'ADMIN'];
const managers = [...admins, 'MANAGER'];
const editors = [...managers, 'EDITOR'];
const analysts = [...managers, 'ANALYST'];

export const grants = {
  'workspace:read': all,
  'workspace:write': admins,
  'workspace:delete': ['OWNER'],
  'workspace:transfer': ['OWNER'],
  'members:manage': admins,
  'audit:read': admins,
  'delivery:read': admins,
  'campaign:read': all,
  'campaign:write': editors,
  'campaign:send': managers,
  'contacts:read': managers,
  'contacts:write': managers,
  'contacts:export': managers,
  'resources:export': managers,
  'template:read': [...editors, 'VIEWER'],
  'template:write': editors,
  'template:delete': admins,
  'automation:read': [...managers, 'VIEWER'],
  'automation:write': managers,
  'analytics:read': analysts,
  'reports:export': [...admins, 'ANALYST'],
  'account:manage': admins,
  'integration:manage': admins,
  'suppression:manage': admins,
  'billing:read': admins,
  'billing:manage': ['OWNER'],
} as const;
export type Permission = keyof typeof grants;

export function permitted(role: string, permission: Permission) {
  // Retain existing memberships and unexpired legacy invitations.
  const allowed: readonly string[] = grants[permission] ?? [];
  return allowed.includes(role === 'MEMBER' ? 'MANAGER' : role);
}

export function canAssign(actor: string, target: string) {
  return (assignable as readonly string[]).includes(target) &&
    (actor === 'OWNER' || (actor === 'ADMIN' && target !== 'ADMIN'));
}

export function roleName(role: WorkspaceRole | string) {
  return role === 'MEMBER' ? 'Manager' : role[0] + role.slice(1).toLowerCase();
}
