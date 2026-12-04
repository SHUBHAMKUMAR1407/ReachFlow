import { getPersistenceMode } from '@/lib/database/config';
import { processUnsubscribeToken } from '@/lib/database/suppression';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'" };

function unavailable(): Response {
  return Response.json({ error: 'Unsubscribe temporarily unavailable' }, { status: 503, headers });
}

/** GET is identical for all tokens and makes no database reads or writes. */
export async function GET(): Promise<Response> {
  try {
    if (getPersistenceMode() !== 'postgres') return unavailable();
    return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Unsubscribe</title><h1>Unsubscribe</h1><p>Confirm that you want to stop receiving emails.</p><form method="post"><button type="submit">Confirm unsubscribe</button></form></html>', { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
  } catch { return unavailable(); }
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (getPersistenceMode() !== 'postgres') return unavailable();
    const params = new URL(request.url).searchParams;
    const raw = params.getAll('token').length === 1 ? params.get('token')! : '';
    await processUnsubscribeToken(raw);
    return Response.json({ status: 'ok', message: 'Your unsubscribe request has been processed.' }, { headers });
  } catch { return unavailable(); }
}
