import 'server-only';
import { publicBrand } from '@/lib/auth/workspaces';
import { permitted, type Permission } from '@/lib/auth/permissions';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getPersistenceMode } from '@/lib/database/config';
import { getAuthMode } from '@/lib/auth/mode';
import { requireUserSession } from '@/lib/auth/context';
import { assertOperatorAuthentication, getRequestWorkspaceContext, requireWorkspaceMembership, AuthorizationError } from '@/lib/database/authorization';
import { getDatabase } from '@/lib/database/client';
import type { DashboardShellState } from './types';

// React cache is request-local. API calls, workers and data mutations retain their live role checks.
const renderIdentity = cache(async () => {
  const requestHeaders = await headers();
  if (getAuthMode() === 'operator') {
    return { ctx:await getRequestWorkspaceContext(requestHeaders), session:null };
  }
  const session = await requireUserSession(requestHeaders);
  const workspaceId = session.session.activeWorkspaceId;
  if (!workspaceId) throw new AuthorizationError();
  return { ctx:await requireWorkspaceMembership(session.user.id,workspaceId), session };
});

export async function dashboardContext(permission: Permission = 'workspace:read') {
  if (getPersistenceMode() !== 'postgres') {
    assertOperatorAuthentication(await headers());
    return null;
  }
  try {
    const {ctx} = await renderIdentity();
    if (!permitted(ctx.role, permission)) redirect('/app');
    return ctx;
  }
  catch (error: unknown) {
    if (!(error instanceof AuthorizationError)) throw error;
    if (error instanceof AuthorizationError && getAuthMode() === 'users') redirect('/onboarding');
    throw new Error('Workspace data is temporarily unavailable');
  }
}

export const getDashboardShellState = cache(async function getDashboardShellState(): Promise<DashboardShellState> {
  const userMode = getAuthMode() === 'users';
  if (getPersistenceMode() === 'sheets') {
    assertOperatorAuthentication(await headers());
    return { name: process.env.APP_AUTH_USER || 'Operator', email: '', userMode: false, postgres: false, role: 'OPERATOR', workspaceId: null,
      workspaceName: 'Legacy operator workspace', verified: false, workspaces: [] };
  }
  try {
    // The shell can still render an access-recovery message if the selected membership was revoked.
    const {ctx,session} = await renderIdentity();
    const db = getDatabase();
    const user = session?.user ?? await db.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { name: true, email: true, emailVerified: true } });
    const members = await db.workspaceMember.findMany({ where: { userId: ctx.userId, deactivatedAt: null, workspace: { deletedAt: null }, ...(userMode ? {} : { workspaceId: ctx.workspaceId }) },
      select: { role: true, workspace: { select: { id: true, name: true, preferences: true } } }, orderBy: { createdAt: 'asc' } });
    const workspace = members.find(item => item.workspace.id === ctx.workspaceId);
    if (!workspace) throw new AuthorizationError();
    return { name: user.name || 'Workspace member', email: user.email, userMode, postgres: true, role: ctx.role,
      workspaceId: ctx.workspaceId, workspaceName: workspace.workspace.name, branding: publicBrand(workspace.workspace.preferences), verified: user.emailVerified,
      workspaces: members.map(item => ({ id: item.workspace.id, name: item.workspace.name, role: item.role })) };
  } catch (error: unknown) {
    if (error instanceof AuthorizationError && userMode) redirect('/onboarding');
    // Operator bindings fail closed without constructing a fictitious workspace context.
    if (error instanceof AuthorizationError) throw new Error('Configure the operator database workspace binding before using the dashboard');
    throw new Error('Dashboard configuration or data is temporarily unavailable');
  }
});
