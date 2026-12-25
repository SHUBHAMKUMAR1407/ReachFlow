import { boundedText } from '@/lib/auth/body';
import { getAuth } from '@/lib/auth/server';
import { getAuthMode } from '@/lib/auth/mode';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';

export const runtime = 'nodejs';
const sensitive = /\/(sign-in|sign-up|request-password-reset|reset-password|send-verification-email|verify-email|change-password|verify-password)/;
async function handler(request: Request) {
  try {
    if (getAuthMode() !== 'users') return Response.json({ error: 'User authentication is disabled' }, { status: 503 });
    const path = new URL(request.url).pathname;
    const endpoint = path.slice('/api/auth'.length);
    const allowed = ['/sign-in/email', '/sign-in/social', '/sign-up/email', '/get-session', '/sign-out',
      '/request-password-reset', '/reset-password', '/verify-email', '/send-verification-email', '/change-password', '/callback/google'];
    if (!allowed.includes(endpoint)) return Response.json({ error: 'Not found' }, { status: 404 });
    // Bound every accepted POST, including routes delegated directly to the auth provider.
    let raw = '';
    if (request.method === 'POST') {
      const text = await boundedText(request, 16384);
      if (text === null) return Response.json({ error: 'Request too large' }, { status: 413 });
      raw = text;
      const headers = new Headers(request.headers);
      headers.delete('content-length');
      headers.delete('transfer-encoding');
      request = new Request(request.url, { method: 'POST', headers, body: raw });
    }
    if (sensitive.test(path)) {
      // Shared route cap is deliberately conservative until a trusted ingress IP is configured.
      if (!await consumeAuthLimit(`route:${path}`, 'shared', 100, 600)) return Response.json({ error: 'Please try again later' }, { status: 429, headers: { 'Retry-After': '600' } });
      if (request.method === 'POST') {
        let body: unknown;
        try { body = JSON.parse(raw); } catch { return Response.json({ error: 'Invalid request' }, { status: 400 }); }
        // Login only identifies the user. Mailbox access always uses the separate Gmail consent flow.
        if (endpoint === '/sign-in/social') {
          if (!body || typeof body !== 'object' || !('provider' in body) || body.provider !== 'google' ||
              Object.keys(body).some(key => !['provider','callbackURL','errorCallbackURL','disableRedirect'].includes(key))) {
            return Response.json({ error: 'Unsupported sign-in options' }, { status: 400 });
          }
          for (const [key,value] of Object.entries(body)) {
            if (key.endsWith('URL') && (typeof value !== 'string' || !['/onboarding','/login','/register','/login?error=google'].includes(value))) {
              return Response.json({error:'Invalid sign-in destination'}, {status:400});
            }
          }
        }
        const identity = body && typeof body === 'object' && 'email' in body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : 'anonymous';
        if (!await consumeAuthLimit(`account:${path}`, identity, 8, 600)) return Response.json({ error: 'Please try again later' }, { status: 429, headers: { 'Retry-After': '600' } });
      }
    }
    const response = await getAuth().handler(request);
    if (['/sign-up/email', '/request-password-reset', '/send-verification-email'].some(endpoint => path.endsWith(endpoint)) && [200, 201, 400, 422, 500].includes(response.status)) {
      // Do not reveal whether an email already belongs to an account.
      return Response.json({ status: true, message: 'If this request can proceed, check your email for the next step.' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  } catch { return Response.json({ error: 'Authentication temporarily unavailable' }, { status: 503 }); }
}
export const GET = handler;
export const POST = handler;
