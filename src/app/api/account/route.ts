import { boundedText } from '@/lib/auth/body';
import { getAuthMode } from '@/lib/auth/mode';
import { requireUserSession, requireReauthentication } from '@/lib/auth/context';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';
import { getDatabase } from '@/lib/database/client';
import { AuthorizationError, isUuid } from '@/lib/database/authorization';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    if (getAuthMode() !== 'users') throw new AuthorizationError();
    const session = await requireUserSession(request.headers);
    const sessions = await getDatabase().session.findMany({ where: { userId: session.user.id, expiresAt: { gt: new Date() } },
      select: { id: true, createdAt: true, expiresAt: true, userAgent: true }, orderBy: { createdAt: 'desc' } });
    return Response.json({ user: { id: session.user.id, name: session.user.name, email: session.user.email, image: session.user.image },
      sessions: sessions.map(item => ({ ...item, current: item.id === session.session.id })) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ error: 'Authentication required' }, { status: 401 }); }
}
export async function POST(request: Request) {
  try {
    if (getAuthMode() !== 'users' || request.headers.get('origin') !== new URL(process.env.AUTH_URL || '').origin) throw new AuthorizationError();
    const session = await requireUserSession(request.headers);
    if (!await consumeAuthLimit('account-settings', session.user.id, 20, 600)) return Response.json({ error: 'Please try later' }, { status: 429 });
    const raw = await boundedText(request, 8192);
    if (raw === null) return Response.json({ error: 'Request too large' }, { status: 413 });
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== 'object' || !('action' in body)) throw new AuthorizationError();
    if (body.action === 'profile') {
      const name = 'name' in body && typeof body.name === 'string' ? body.name.trim() : '';
      const image = 'image' in body && typeof body.image === 'string' ? body.image.trim() : '';
      if (!name || name.length > 100 || image.length > 2048) throw new AuthorizationError();
      if (image) { const url = new URL(image); if (url.protocol !== 'https:' || url.username || url.password) throw new AuthorizationError(); }
      await getDatabase().user.update({ where: { id: session.user.id }, data: { name, image: image || null } });
    } else if (body.action === 'revoke') {
      await requireReauthentication(request.headers, 'password' in body ? body.password : undefined);
      if (!('sessionId' in body) || typeof body.sessionId !== 'string' || !isUuid(body.sessionId)) throw new AuthorizationError();
      await getDatabase().session.deleteMany({ where: { id: body.sessionId, userId: session.user.id } });
    } else throw new AuthorizationError();
    return Response.json({ success: true });
  } catch { return Response.json({ error: 'Account change could not be completed; sign in again if needed' }, { status: 403 }); }
}
