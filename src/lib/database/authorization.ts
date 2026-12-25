import 'server-only';
import { permitted, type Permission } from '@/lib/auth/permissions';
import { timingSafeEqual } from 'node:crypto';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { WorkspaceRole } from '@/generated/prisma/enums';
import { getDatabase } from '@/lib/database/client';
import { getAuthMode } from '@/lib/auth/mode';

export type DatabaseSession = PrismaClient | Prisma.TransactionClient;
export type { Permission } from '@/lib/auth/permissions';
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


export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** userId must originate from server-verified authentication, never request JSON. */
export async function requireWorkspaceMembership(
  userId: string, workspaceId: string, permission: Permission = 'workspace:read', database: DatabaseSession = getDatabase(),
): Promise<WorkspaceContext> {
  if (!isUuid(userId) || !isUuid(workspaceId)) throw new AuthorizationError();
  const member = await database.workspaceMember.findUnique({ where: { deactivatedAt: null, workspace: { deletedAt: null }, workspaceId_userId: { workspaceId, userId } } });
  if (!member || !permitted(member.role, permission)) throw new AuthorizationError();
  return Object.freeze({ userId, workspaceId, memberId: member.id, role: member.role, [brand]: true as const });
}

/** Recheck membership on each operation so revocations and role changes take effect. */
export async function requirePermission(context: WorkspaceContext, permission: Permission, database: DatabaseSession = getDatabase()): Promise<WorkspaceRole> {
  if (!context || context[brand] !== true) throw new AuthorizationError();
  const live = await requireWorkspaceMembership(context.userId, context.workspaceId, permission, database);
  if (context.memberId !== live.memberId) throw new AuthorizationError();
  return live.role;
}

function same(left: string, right: string): boolean {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function assertOperatorAuthentication(headers: Headers): void {
  if (getAuthMode() !== 'operator') throw new AuthorizationError();
  const user = process.env.APP_AUTH_USER, password = process.env.APP_AUTH_PASSWORD;
  const authorization = headers.get('authorization') || '';
  if (!user || !password || !authorization.startsWith('Basic ')) throw new AuthorizationError();
  const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 1 || !same(decoded.slice(0, colon), user) || !same(decoded.slice(colon + 1), password)) throw new AuthorizationError();
}

export async function getOperatorWorkspaceContext(headers: Headers, permission: Permission = 'workspace:read'): Promise<WorkspaceContext> {
  assertOperatorAuthentication(headers);
  const userId = process.env.OPERATOR_USER_ID || '', workspaceId = process.env.OPERATOR_WORKSPACE_ID || '';
  return requireWorkspaceMembership(userId, workspaceId, permission);
}

export async function getRequestWorkspaceContext(headers: Headers, permission: Permission = 'workspace:read'): Promise<WorkspaceContext> {
  if (getAuthMode() === 'operator') return getOperatorWorkspaceContext(headers, permission);
  const { getUserWorkspaceContext } = await import('@/lib/auth/context');
  return getUserWorkspaceContext(headers, permission);
}
