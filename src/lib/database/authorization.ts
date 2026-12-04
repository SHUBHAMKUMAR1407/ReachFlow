import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { WorkspaceRole } from '@/generated/prisma/enums';
import { getDatabase } from '@/lib/database/client';
import { getAuthMode } from '@/lib/auth/mode';

export type DatabaseSession = PrismaClient | Prisma.TransactionClient;
export type Permission = 'workspace:read' | 'workspace:delete' | 'workspace:transfer' | 'contacts:write' | 'campaign:send' | 'account:manage' | 'integration:manage' | 'members:manage' | 'suppression:manage' | 'audit:read';
const brand = Symbol('verified-workspace-membership');
export interface WorkspaceContext {
  readonly userId: string;
  readonly workspaceId: string;
  readonly memberId: string;
  readonly role: WorkspaceRole;
  readonly [brand]: true;
}

export class AuthorizationError extends Error {
  constructor() { super('Workspace access denied'); }
}

function permitted(role: WorkspaceRole, permission: Permission): boolean {
  if (role === 'OWNER') return true;
  if (role === 'ADMIN') return !['workspace:delete', 'workspace:transfer'].includes(permission);
  if (permission === 'workspace:read') return true;
  return role === 'MEMBER' && ['contacts:write', 'campaign:send'].includes(permission);
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** userId must originate from server-verified authentication, never request JSON. */
export async function requireWorkspaceMembership(
  userId: string, workspaceId: string, permission: Permission = 'workspace:read', database: DatabaseSession = getDatabase(),
): Promise<WorkspaceContext> {
  if (!isUuid(userId) || !isUuid(workspaceId)) throw new AuthorizationError();
  const member = await database.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
  if (!member || !permitted(member.role, permission)) throw new AuthorizationError();
  return Object.freeze({ userId, workspaceId, memberId: member.id, role: member.role, [brand]: true as const });
}

/** Recheck membership on each operation so revocations and role changes take effect. */
export async function requirePermission(context: WorkspaceContext, permission: Permission, database: DatabaseSession = getDatabase()): Promise<void> {
  if (!context || context[brand] !== true) throw new AuthorizationError();
  await requireWorkspaceMembership(context.userId, context.workspaceId, permission, database);
}

function same(left: string, right: string): boolean {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function getOperatorWorkspaceContext(headers: Headers, permission: Permission = 'workspace:read'): Promise<WorkspaceContext> {
  if (getAuthMode() !== 'operator') throw new AuthorizationError();
  const user = process.env.APP_AUTH_USER, password = process.env.APP_AUTH_PASSWORD;
  const authorization = headers.get('authorization') || '';
  if (!user || !password || !authorization.startsWith('Basic ')) throw new AuthorizationError();
  const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 1 || !same(decoded.slice(0, colon), user) || !same(decoded.slice(colon + 1), password)) throw new AuthorizationError();
  const userId = process.env.OPERATOR_USER_ID || '', workspaceId = process.env.OPERATOR_WORKSPACE_ID || '';
  return requireWorkspaceMembership(userId, workspaceId, permission);
}

export async function getRequestWorkspaceContext(headers: Headers, permission: Permission = 'workspace:read'): Promise<WorkspaceContext> {
  if (getAuthMode() === 'operator') return getOperatorWorkspaceContext(headers, permission);
  const { getUserWorkspaceContext } = await import('@/lib/auth/context');
  return getUserWorkspaceContext(headers, permission);
}
