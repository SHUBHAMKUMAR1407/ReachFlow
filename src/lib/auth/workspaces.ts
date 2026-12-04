import 'server-only';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, requireWorkspaceMembership, AuthorizationError, type WorkspaceContext } from '@/lib/database/authorization';
import { normalizeEmail } from '@/lib/database/suppression';
import { sendAuthMail, type AuthMailTransport } from './mail';

function name(value: string): string {
  const result = value.trim();
  if (!result || result.length > 100 || /[\x00-\x1f]/.test(result)) throw new Error('Workspace name must be 1–100 characters');
  return result;
}
async function lock(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`workspace:${id}`}, 0))::text`;
}
async function audit(tx: Prisma.TransactionClient, ctx: WorkspaceContext, action: string, entityId: string) {
  await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorMemberId: ctx.memberId, actorUserId: ctx.userId, action, entityType: 'Workspace', entityId } });
}

export async function createWorkspace(userId: string, label: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user?.emailVerified) throw new AuthorizationError();
    const workspace = await tx.workspace.create({ data: { name: name(label), slug: `workspace-${randomUUID()}` } });
    await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: 'OWNER' } });
    await tx.auditLog.create({ data: { workspaceId: workspace.id, action: 'workspace.created', entityType: 'Workspace', entityId: workspace.id } });
    return workspace;
  });
}

/** Called after registration, including unverified accounts; never grants existing workspaces. */
export async function ensurePersonalWorkspace(userId: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, `personal:${userId}`);
    const existing = await tx.workspaceMember.findFirst({ where: { userId }, include: { workspace: true } });
    if (existing) return existing.workspace;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const workspace = await tx.workspace.create({ data: { name: `${(user.name || 'Personal').slice(0, 70)} workspace`, slug: `personal-${userId}` } });
    await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: 'OWNER' } });
    return workspace;
  });
}

export async function renameWorkspace(ctx: WorkspaceContext, label: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await requirePermission(ctx, 'members:manage', tx);
    await tx.workspace.update({ where: { id: ctx.workspaceId }, data: { name: name(label) } });
    await audit(tx, ctx, 'workspace.renamed', ctx.workspaceId);
  });
}

export async function updatePreferences(ctx: WorkspaceContext, timezone: string, db: PrismaClient = getDatabase()) {
  if (timezone.length > 100) throw new Error('Invalid timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); } catch { throw new Error('Invalid timezone'); }
  await requirePermission(ctx, 'members:manage', db);
  await db.workspace.update({ where: { id: ctx.workspaceId }, data: { preferences: { timezone } } });
}

export async function changeMember(ctx: WorkspaceContext, memberId: string, role: 'ADMIN' | 'MEMBER' | 'REMOVE', db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    const current = await requireWorkspaceMembership(ctx.userId, ctx.workspaceId, 'members:manage', tx);
    const target = await tx.workspaceMember.findUnique({ where: { workspaceId_id: { workspaceId: ctx.workspaceId, id: memberId } } });
    // Ownership can only change through the dedicated transfer transaction.
    if (!target || target.role === 'OWNER' || target.userId === ctx.userId || (current.role !== 'OWNER' && (target.role !== 'MEMBER' || role !== 'REMOVE'))) throw new AuthorizationError();
    if (role === 'REMOVE') {
      // Preserve attribution without retaining an active membership or deleting audit history.
      await tx.auditLog.updateMany({ where: { workspaceId: ctx.workspaceId, actorMemberId: target.id }, data: { actorMemberId: null, actorUserId: target.userId } });
      await tx.workspaceMember.delete({ where: { id: target.id } });
    }
    else await tx.workspaceMember.update({ where: { id: target.id }, data: { role } });
    await audit(tx, current, role === 'REMOVE' ? 'member.removed' : 'member.role.changed', target.id);
  });
}

export async function transferOwnership(ctx: WorkspaceContext, memberId: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    const current = await requireWorkspaceMembership(ctx.userId, ctx.workspaceId, 'workspace:transfer', tx);
    const target = await tx.workspaceMember.findUnique({ where: { workspaceId_id: { workspaceId: ctx.workspaceId, id: memberId } }, include: { user: true } });
    if (!target || target.id === current.memberId || !target.user.emailVerified) throw new AuthorizationError();
    await tx.workspaceMember.update({ where: { id: target.id }, data: { role: 'OWNER' } });
    await tx.workspaceMember.update({ where: { id: current.memberId }, data: { role: 'ADMIN' } });
    await audit(tx, current, 'workspace.ownership.transferred', target.id);
  });
}

export async function inviteMember(ctx: WorkspaceContext, email: string, role: 'ADMIN' | 'MEMBER', send: AuthMailTransport = sendAuthMail, db: PrismaClient = getDatabase()) {
  const raw = randomBytes(32).toString('base64url');
  const normalizedEmail = normalizeEmail(email);
  const invitation = await db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    const current = await requireWorkspaceMembership(ctx.userId, ctx.workspaceId, 'members:manage', tx);
    if (role === 'ADMIN' && current.role !== 'OWNER') throw new AuthorizationError();
    await tx.workspaceInvitation.updateMany({ where: { workspaceId: ctx.workspaceId, email: normalizedEmail, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const row = await tx.workspaceInvitation.create({ data: { workspaceId: ctx.workspaceId, email: normalizedEmail, role,
      tokenHash: createHash('sha256').update(raw).digest('hex'), invitedBy: current.memberId, expiresAt: new Date(Date.now() + 48 * 3600000) } });
    await audit(tx, current, 'member.invited', row.id);
    return row;
  });
  const url = new URL('/onboarding', process.env.AUTH_URL);
  url.searchParams.set('invitation', raw);
  try { await send({ to: normalizedEmail, subject: 'Your ReachFlow workspace invitation', url: url.toString() }); }
  catch {
    await db.workspaceInvitation.update({ where: { id: invitation.id }, data: { revokedAt: new Date() } });
    throw new Error('Invitation email unavailable');
  }
  return { id: invitation.id, expiresAt: invitation.expiresAt };
}

export async function acceptInvitation(userId: string, raw: string, db: PrismaClient = getDatabase()) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new AuthorizationError();
  const tokenHash = createHash('sha256').update(raw).digest('hex');
  return db.$transaction(async tx => {
    const initial = await tx.workspaceInvitation.findUnique({ where: { tokenHash } });
    if (!initial) throw new AuthorizationError();
    await lock(tx, initial.workspaceId);
    const invitation = await tx.workspaceInvitation.findUniqueOrThrow({ where: { tokenHash } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.emailVerified || user.email.toLowerCase() !== invitation.email || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= new Date() || invitation.role === 'OWNER') throw new AuthorizationError();
    // A removed inviter cannot leave an outstanding privilege-granting capability.
    const inviter = await tx.workspaceMember.findUnique({ where: { workspaceId_id: { workspaceId: invitation.workspaceId, id: invitation.invitedBy } } });
    if (!inviter || !['OWNER', 'ADMIN'].includes(inviter.role) || (invitation.role === 'ADMIN' && inviter.role !== 'OWNER')) throw new AuthorizationError();
    await tx.workspaceMember.upsert({ where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId } },
      create: { workspaceId: invitation.workspaceId, userId, role: invitation.role }, update: {} });
    await tx.workspaceInvitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
    await tx.auditLog.create({ data: { workspaceId: invitation.workspaceId, action: 'invitation.accepted', entityType: 'WorkspaceInvitation', entityId: invitation.id } });
    return { workspaceId: invitation.workspaceId };
  });
}
