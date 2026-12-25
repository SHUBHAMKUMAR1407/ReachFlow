import { checkOwnership, checkSeat, quotaLock } from '@/lib/billing/usage';
import 'server-only';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, requireWorkspaceMembership, AuthorizationError, type WorkspaceContext } from '@/lib/database/authorization';
import { PlanError } from '@/lib/billing/catalog';
import { canAssign } from './permissions';
import type { WorkspaceRole } from '@/generated/prisma/enums';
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
  await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorMemberId: ctx.memberId, actorUserId: ctx.userId, action, entityType: action.startsWith('invitation.') || action === 'member.invited' ? 'WorkspaceInvitation' : action.startsWith('member.') ? 'WorkspaceMember' : 'Workspace', entityId } });
}

export async function createWorkspace(userId: string, label: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user?.emailVerified) throw new AuthorizationError();
    await checkOwnership(tx,userId);
    const workspace = await tx.workspace.create({ data: { name: name(label), slug: `workspace-${randomUUID()}` } });
    await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: 'OWNER' } });
    await tx.auditLog.create({ data: { workspaceId: workspace.id, action: 'workspace.created', entityType: 'Workspace', entityId: workspace.id } });
    return { id: workspace.id, name: workspace.name };
  });
}

/** Called after registration, including unverified accounts; never grants existing workspaces. */
export async function ensurePersonalWorkspace(userId: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, `personal:${userId}`);
    const existing = await tx.workspaceMember.findFirst({ where: { userId, deactivatedAt:null, workspace:{deletedAt:null} }, include: { workspace: true } });
    if (existing) return existing.workspace;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const workspace = await tx.workspace.create({ data: { name: `${(user.name || 'Personal').slice(0, 70)} workspace`, slug: `personal-${randomUUID()}` } });
    await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: 'OWNER' } });
    return workspace;
  });
}

export async function renameWorkspace(ctx: WorkspaceContext, label: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    await requirePermission(ctx, 'workspace:write', tx);
    await tx.workspace.update({ where: { id: ctx.workspaceId }, data: { name: name(label) } });
    await audit(tx, ctx, 'workspace.renamed', ctx.workspaceId);
  });
}

export async function updatePreferences(ctx: WorkspaceContext, timezone: string, db: PrismaClient = getDatabase()) {
  if (timezone.length > 100) throw new Error('Invalid timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); } catch { throw new Error('Invalid timezone'); }
  await saveBrand(ctx, { timezone }, db);
}

export type MemberChange = WorkspaceRole | 'REMOVE' | 'DISABLE' | 'ENABLE';

export async function changeMember(ctx: WorkspaceContext, memberId: string, role: MemberChange, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    await requirePermission(ctx, 'members:manage', tx);
    const current = await requireWorkspaceMembership(ctx.userId, ctx.workspaceId, 'members:manage', tx);
    const target = await tx.workspaceMember.findUnique({ where: { workspaceId_id: { workspaceId: ctx.workspaceId, id: memberId } } });
    const changingStatus = role === 'DISABLE' || role === 'ENABLE';
    // Ownership can only change through the dedicated transfer transaction.
    if (!target || target.role === 'OWNER' || target.userId === ctx.userId || !canAssign(current.role, target.role === 'MEMBER' ? 'MANAGER' : target.role) ||
      (role !== 'REMOVE' && !changingStatus && !canAssign(current.role, role === 'MEMBER' ? 'MANAGER' : role))) throw new AuthorizationError();
    if (role !== target.role) await revokeOutstanding(tx, ctx.workspaceId, target.id);
    if (role === 'REMOVE' || role === 'DISABLE') {
      await tx.session.updateMany({ where: { userId: target.userId, activeWorkspaceId: ctx.workspaceId }, data: { activeWorkspaceId: null } });
    }
    if (role === 'REMOVE') {
      // Preserve attribution without retaining an active membership or deleting audit history.
      await tx.auditLog.updateMany({ where: { workspaceId: ctx.workspaceId, actorMemberId: target.id }, data: { actorMemberId: null, actorUserId: target.userId } });
      await tx.workspaceMember.delete({ where: { id: target.id } });
    }
    else if (changingStatus) {
      if (role === 'ENABLE') await checkSeat(tx,ctx.workspaceId);
      if (!!target.deactivatedAt !== (role === 'ENABLE')) throw new AuthorizationError();
      await tx.workspaceMember.update({ where: { id: target.id }, data: { deactivatedAt: role === 'DISABLE' ? new Date() : null } });
    } else await tx.workspaceMember.update({ where: { id: target.id }, data: { role } });
    await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorMemberId: current.memberId, actorUserId: current.userId,
      action: role === 'REMOVE' ? 'member.removed' : role === 'DISABLE' ? 'member.deactivated' : role === 'ENABLE' ? 'member.reactivated' : 'member.role.changed', entityType: 'WorkspaceMember', entityId: target.id,
      metadata: { previousRole: target.role, nextRole: role } } });
  });
}

export async function transferOwnership(ctx: WorkspaceContext, memberId: string, db: PrismaClient = getDatabase()) {
  return db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    await requirePermission(ctx, 'workspace:transfer', tx);
    const current = await requireWorkspaceMembership(ctx.userId, ctx.workspaceId, 'workspace:transfer', tx);
    const target = await tx.workspaceMember.findUnique({ where: { workspaceId_id: { workspaceId: ctx.workspaceId, id: memberId } }, include: { user: true } });
    if (!target || target.deactivatedAt || target.id === current.memberId || !target.user.emailVerified) throw new AuthorizationError();
    await revokeOutstanding(tx, ctx.workspaceId, current.memberId);
    await checkOwnership(tx,target.userId);
    await tx.workspaceMember.update({ where: { id: current.memberId }, data: { role: 'ADMIN' } });
    await tx.workspaceMember.update({ where: { id: target.id }, data: { role: 'OWNER' } });
    await audit(tx, current, 'workspace.ownership.transferred', target.id);
  });
}

export async function inviteMember(ctx: WorkspaceContext, email: string, role: WorkspaceRole, send: AuthMailTransport = sendAuthMail, db: PrismaClient = getDatabase()) {
  const raw = randomBytes(32).toString('base64url');
  const normalizedEmail = normalizeEmail(email);
  const url = new URL('/onboarding', process.env.AUTH_URL);
  url.searchParams.set('invitation', raw);
  const invitation = await db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    await requirePermission(ctx, 'workspace:read', tx);
    const current = await requireWorkspaceMembership(ctx.userId, ctx.workspaceId, 'members:manage', tx);
    if (!canAssign(current.role, role === 'MEMBER' ? 'MANAGER' : role) || await tx.workspaceMember.findFirst({ where: { workspaceId: ctx.workspaceId, user: { email: { equals: normalizedEmail, mode: 'insensitive' } } } })) throw new AuthorizationError();
    await tx.workspaceInvitation.updateMany({ where: { workspaceId: ctx.workspaceId, email: normalizedEmail, declinedAt: null, acceptedAt: null, revokedAt: null, ...(current.role === 'OWNER' ? {} : { role: { notIn: ['ADMIN', 'OWNER'] } }) }, data: { revokedAt: new Date() } });
    await checkSeat(tx,ctx.workspaceId,true);
    const row = await tx.workspaceInvitation.create({ data: { workspaceId: ctx.workspaceId, email: normalizedEmail, role,
      tokenHash: createHash('sha256').update(raw).digest('hex'), invitedBy: current.memberId, expiresAt: new Date(Date.now() + 48 * 3600000) } });
    await audit(tx, current, 'member.invited', row.id);
    return row;
  });
  try { await send({ to: normalizedEmail, subject: 'Your ReachFlow workspace invitation', url: url.toString() }); }
  catch {
    await db.$transaction(async tx => {
      await lock(tx, ctx.workspaceId);
      await tx.workspaceInvitation.updateMany({ where: { id: invitation.id, acceptedAt:null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, action:'invitation.delivery.failed', entityType:'WorkspaceInvitation', entityId:invitation.id } });
    });
    throw new Error('Invitation email unavailable');
  }
  return { id: invitation.id, expiresAt: invitation.expiresAt };
}

export async function acceptInvitation(userId: string, raw: string, db: PrismaClient = getDatabase(), decline = false) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new AuthorizationError();
  const tokenHash = createHash('sha256').update(raw).digest('hex');
  return db.$transaction(async tx => {
    const initial = await tx.workspaceInvitation.findUnique({ where: { tokenHash } });
    if (!initial) throw new AuthorizationError();
    await lock(tx, initial.workspaceId);
    const invitation = await tx.workspaceInvitation.findUniqueOrThrow({ where: { tokenHash } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (invitation.declinedAt || !user.emailVerified || user.email.toLowerCase() !== invitation.email || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= new Date() || invitation.role === 'OWNER') throw new AuthorizationError();
    // A removed inviter cannot leave an outstanding privilege-granting capability.
    const inviter = await tx.workspaceMember.findUnique({ where: { workspaceId_id: { workspaceId: invitation.workspaceId, id: invitation.invitedBy } } });
    if (!inviter || inviter.deactivatedAt || !await tx.workspace.findFirst({ where: { id: invitation.workspaceId, deletedAt: null } }) || !['OWNER', 'ADMIN'].includes(inviter.role) || (invitation.role === 'ADMIN' && inviter.role !== 'OWNER')) throw new AuthorizationError();
    const workspaceId = invitation.workspaceId;
    if (!decline) await checkSeat(tx,workspaceId);
    if (!decline) await tx.workspaceMember.create({ data: { workspaceId, userId, role: invitation.role } });
    await tx.workspaceInvitation.update({ where: { id: invitation.id }, data: decline ? { declinedAt: new Date() } : { acceptedAt: new Date() } });
    await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: decline ? 'invitation.declined' : 'invitation.accepted', entityType: 'WorkspaceInvitation', entityId: invitation.id } });
    return { workspaceId };
  });
}

async function revokeOutstanding(tx: Prisma.TransactionClient, workspaceId: string, invitedBy?: string) {
  await tx.workspaceInvitation.updateMany({ where: { workspaceId, invitedBy, acceptedAt: null, declinedAt: null, revokedAt: null },
    data: { revokedAt: new Date() } });
}

export async function revokeInvitation(ctx: WorkspaceContext, id: string, db = getDatabase()) {
  await db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    const role = await requirePermission(ctx, 'members:manage', tx);
    const result = await tx.workspaceInvitation.updateMany({ where: {
      id, workspaceId: ctx.workspaceId, acceptedAt: null, declinedAt: null, revokedAt: null,
      ...(role === 'OWNER' ? {} : { role: { notIn: ['ADMIN', 'OWNER'] } }),
    }, data: { revokedAt: new Date() } });
    if (!result.count) throw new AuthorizationError();
    await audit(tx, ctx, 'invitation.revoked', id);
  });
}

export type Brand = { timezone: string; logo?: string; color?: string; brand?: string };
export function publicBrand(value: Prisma.JsonValue): Brand {
  const data = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const text = (key: string) => typeof data[key] === 'string' ? data[key] : '';
  const logo = text('logo');
  return { timezone: text('timezone') || 'UTC', brand: text('brand').slice(0,100),
    color: /^#[0-9a-f]{6}$/i.test(text('color')) ? text('color') : '#4f46e5',
    logo: logo.length <= 64000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(logo) ? logo : '' };
}

export async function saveBrand(ctx: WorkspaceContext, input: Brand, db = getDatabase()) {
  if (!input.timezone.trim() || input.timezone.length > 100) throw new Error('Invalid timezone');
  new Intl.DateTimeFormat('en', { timeZone: input.timezone });
  const clean = publicBrand(input);
  const logo = input.logo && Buffer.from(input.logo.slice('data:image/png;base64,'.length),'base64');
  if (logo && (logo.length < 33 || logo.toString('ascii',12,16) !== 'IHDR' ||
      logo.readUInt32BE(16) > 1024 || logo.readUInt32BE(20) > 1024 ||
      !logo.readUInt32BE(16) || !logo.readUInt32BE(20))) throw new Error('Invalid logo dimensions');
  if ((input.logo && clean.logo !== input.logo) || (input.color && clean.color !== input.color) ||
    (input.brand && name(input.brand) !== input.brand)) throw new Error('Invalid brand');
  await db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    await requirePermission(ctx, 'workspace:write', tx);
    const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId } });
    const preferences = workspace.preferences as Prisma.JsonObject;
    await tx.workspace.update({ where: { id: ctx.workspaceId }, data: { preferences: { ...preferences, ...input } } });
    await audit(tx, ctx, 'workspace.preferences.updated', ctx.workspaceId);
  });
}

export async function deleteWorkspace(ctx: WorkspaceContext, confirmation: string, db = getDatabase()) {
  await db.$transaction(async tx => {
    await lock(tx, ctx.workspaceId);
    await quotaLock(tx,'billing:'+ctx.workspaceId);
    await requirePermission(ctx, 'workspace:delete', tx);
    const billing = await tx.billingAccount.findUnique({where:{workspaceId:ctx.workspaceId}});
    if (billing?.subscriptionId || billing?.checkoutId) throw new PlanError('Close checkout or end the subscription before deleting this workspace');
    const deletedAt = new Date();
    const result = await tx.workspace.updateMany({ where: { id: ctx.workspaceId, deletedAt: null, name: confirmation },
      data: { deletedAt, sendingPaused: true } });
    if (result.count !== 1) throw new AuthorizationError();
    await revokeOutstanding(tx, ctx.workspaceId);
    await tx.session.updateMany({ where: { activeWorkspaceId: ctx.workspaceId }, data: { activeWorkspaceId: null } });
    await audit(tx, ctx, 'workspace.deleted', ctx.workspaceId);
  });
}

export async function teamData(ctx: WorkspaceContext, search: string, db = getDatabase()) {
  const workspaceId = ctx.workspaceId;
  return db.$transaction(async tx => {
    await requirePermission(ctx, 'members:manage', tx);
    const members = await tx.workspaceMember.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' },
      select: { id: true, role: true, createdAt: true, deactivatedAt: true, user: { select: { name: true, email: true, emailVerified: true } } } });
    const invitations = await tx.workspaceInvitation.findMany({ where: { workspaceId, acceptedAt: null, revokedAt: null, declinedAt: null },
      select: { id: true, email: true, role: true, expiresAt: true }, orderBy: { createdAt: 'desc' } });
    await requirePermission(ctx, 'audit:read', tx);
    const contains = search.trim().slice(0,100).replace(/[\\%_]/g, '\\$&');
    const logs = await tx.auditLog.findMany({ where: { workspaceId, OR: [
      { action: { contains, mode: 'insensitive' } }, { entityType: { contains, mode: 'insensitive' } },
      { actorMember: { user: { email: { contains, mode: 'insensitive' } } } },
    ] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100,
    select: { id: true, createdAt: true, action: true, entityType: true, actorMember: { select: { user: { select: { email: true } } } } } });
    return { members, invitations, logs, asOf: Date.now() };
  });
}
