import { boundedText } from '@/lib/auth/body';
import { getAuthMode } from '@/lib/auth/mode';
import { getPersistenceMode } from '@/lib/database/config';
import { getRequestWorkspaceContext, AuthorizationError } from '@/lib/database/authorization';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';
import { importDashboardContacts } from '@/lib/dashboard/contacts';

export async function POST(request: Request) {
  try {
    if (getPersistenceMode() !== 'postgres') return Response.json({ error: 'PostgreSQL contact import is unavailable in Sheets mode' }, { status: 409 });
    if (getAuthMode() === 'users' && request.headers.get('origin') !== new URL(process.env.AUTH_URL || '').origin) throw new AuthorizationError();
    const ctx = await getRequestWorkspaceContext(request.headers, 'contacts:write');
    if (getAuthMode() === 'users' && !await consumeAuthLimit('dashboard-contact-import', ctx.userId, 10, 600)) return Response.json({ error: 'Please try again later' }, { status: 429 });
    const raw = await boundedText(request, 262144);
    if (raw === null) return Response.json({ error: 'Request too large' }, { status: 413 });
    const body: unknown = JSON.parse(raw);
    const result = await importDashboardContacts(ctx, body);
    return Response.json(result);
  } catch (error: unknown) {
    return Response.json({ error: 'Import could not be completed. Use up to 100 rows with a valid email column.' }, { status: error instanceof AuthorizationError ? 403 : 400 });
  }
}
