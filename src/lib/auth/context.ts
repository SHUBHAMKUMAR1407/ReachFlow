import 'server-only';
import { getAuth } from './server';
import { getDatabase } from '@/lib/database/client';
import { requireWorkspaceMembership, AuthorizationError, type Permission } from '@/lib/database/authorization';

export async function requireUserSession(headers: Headers) {
  const session = await getAuth().api.getSession({ headers });
  if (!session?.user.emailVerified || session.session.expiresAt <= new Date()) throw new AuthorizationError();
  return session;
}
export async function getUserWorkspaceContext(headers: Headers, permission: Permission = 'workspace:read') {
  const session = await requireUserSession(headers);
  const workspaceId = session.session.activeWorkspaceId;
  if (!workspaceId) throw new AuthorizationError();
  return requireWorkspaceMembership(session.user.id, workspaceId, permission);
}
export async function requireReauthentication(headers: Headers, password: unknown) {
  const session = await requireUserSession(headers);
  const credential = await getDatabase().account.findFirst({ where: { userId: session.user.id, providerId: 'credential' }, select: { id: true } });
  if (credential) {
    if (typeof password !== 'string' || password.length > 128) throw new AuthorizationError();
    try { await getAuth().api.verifyPassword({ headers, body: { password } }); } catch { throw new AuthorizationError(); }
  } else if (Date.now() - session.session.createdAt.getTime() > 900000) throw new AuthorizationError();
  return session;
}
