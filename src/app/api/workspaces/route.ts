import { boundedText } from '@/lib/auth/body';
import { PlanError } from '@/lib/billing/catalog';
import { getAuthMode } from '@/lib/auth/mode';
import { requireUserSession, requireReauthentication } from '@/lib/auth/context';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';
import { getDatabase } from '@/lib/database/client';
import { requireWorkspaceMembership, AuthorizationError, isUuid } from '@/lib/database/authorization';
import { permitted, canAssign } from '@/lib/auth/permissions';
import type { WorkspaceRole } from '@/generated/prisma/enums';
import { type MemberChange, teamData, revokeInvitation, deleteWorkspace, saveBrand, publicBrand, acceptInvitation, changeMember, createWorkspace, inviteMember, renameWorkspace, transferOwnership, updatePreferences } from '@/lib/auth/workspaces';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    if (getAuthMode() !== 'users') throw new AuthorizationError();
    const session = await requireUserSession(request.headers);
    const memberships = await getDatabase().workspaceMember.findMany({ where: { userId: session.user.id, deactivatedAt: null, workspace: { deletedAt: null } }, include: { workspace: true }, orderBy: { createdAt: 'asc' } });
    const selected = memberships.find(item => item.workspaceId === session.session.activeWorkspaceId);
    const team = selected && permitted(selected.role,'members:manage')
      ? await teamData(await requireWorkspaceMembership(session.user.id, selected.workspaceId, 'members:manage'), new URL(request.url).searchParams.get('q') || '')
      : { members: [], invitations: [], logs: [] };
    return Response.json({ memberships: memberships.map(item => ({ id: item.workspaceId, name: item.workspace.name, role: item.role, preferences: publicBrand(item.workspace.preferences) })),
      activeWorkspaceId: selected?.workspaceId || null, ...team }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ error: 'Workspace access denied' }, { status: 403 }); }
}

export async function POST(request: Request) {
  try {
    if (getAuthMode() !== 'users' || request.headers.get('origin') !== new URL(process.env.AUTH_URL || '').origin) throw new AuthorizationError();
    const session = await requireUserSession(request.headers);
    if (!await consumeAuthLimit('workspace-actions', session.user.id, 30, 600)) return Response.json({ error: 'Please try again later' }, { status: 429 });
    const raw = await boundedText(request, 70000);
    if (raw === null) return Response.json({ error: 'Request too large' }, { status: 413 });
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== 'object' || !('action' in body) || typeof body.action !== 'string') throw new AuthorizationError();
    const field = (key: string): string => key in body && typeof body[key as keyof typeof body] === 'string' ? String(body[key as keyof typeof body]) : '';
    const db = getDatabase();
    if (body.action === 'create') return Response.json(await createWorkspace(session.user.id, field('name')));
    if (body.action === 'accept' || body.action === 'decline') return Response.json(await acceptInvitation(session.user.id, field('token'), db, body.action === 'decline'));
    if (body.action === 'switch') {
      const workspaceId = field('workspaceId');
      await requireWorkspaceMembership(session.user.id, workspaceId);
      await db.session.updateMany({ where: { id: session.session.id, userId: session.user.id }, data: { activeWorkspaceId: workspaceId } });
      return Response.json({ success: true });
    }
    const workspaceId = session.session.activeWorkspaceId;
    if (!workspaceId || (field('workspaceId') && field('workspaceId') !== workspaceId)) throw new AuthorizationError();
    const ctx = await requireWorkspaceMembership(session.user.id, workspaceId, 'members:manage');
    if (body.action === 'rename') await renameWorkspace(ctx, field('name'));
    else if (body.action === 'preferences') await updatePreferences(ctx, field('timezone'));
    else if (body.action === 'branding') await saveBrand(ctx, { timezone: field('timezone'), brand: field('brand').trim(), logo: field('logo'), color: field('color') });
    else if (body.action === 'delete' || body.action === 'revoke') {
      if (field('workspaceId') !== workspaceId) throw new AuthorizationError();
      await requireReauthentication(request.headers, field('password'));
      if (body.action === 'delete') await deleteWorkspace(ctx, field('confirmation'));
      else { if (!isUuid(field('id'))) throw new AuthorizationError(); await revokeInvitation(ctx, field('id')); }
    }
    else if (body.action === 'invite') {
      const role = field('role');
      if (role !== 'MEMBER' && !canAssign(ctx.role, role)) throw new AuthorizationError();
      await requireReauthentication(request.headers, field('password'));
      return Response.json(await inviteMember(ctx, field('email'), role as WorkspaceRole));
    } else if (body.action === 'member' || body.action === 'transfer') {
      const memberId = field('memberId');
      if (!isUuid(memberId)) throw new AuthorizationError();
      await requireReauthentication(request.headers, field('password'));
      if (body.action === 'transfer') await transferOwnership(ctx, memberId);
      else {
        const role = field('role');
        if (!['MEMBER', 'REMOVE', 'DISABLE', 'ENABLE'].includes(role) && !canAssign(ctx.role, role)) throw new AuthorizationError();
        await changeMember(ctx, memberId, role as MemberChange);
      }
    } else throw new AuthorizationError();
    return Response.json({ success: true });
  } catch (error: unknown) {
    return Response.json({ error: error instanceof PlanError ? error.message : 'Workspace operation could not be completed' }, { status: error instanceof PlanError ? 409 : error instanceof AuthorizationError ? 403 : 400 });
  }
}
