import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthMode } from '@/lib/auth/mode';

function equal(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Mutually exclusive user-session and legacy operator access controls. */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // Readiness checks its own dedicated secret. Neither probe accepts mutations.
  if (['/api/health/live','/api/health/ready'].includes(path) && ['GET','HEAD'].includes(request.method)) return NextResponse.next();
  // Marketing is public; the dashboard and campaign wizard stay protected.
  if (['/ui/config', '/ui/plans'].includes(path) && ['GET', 'HEAD'].includes(request.method)) return NextResponse.next();
  if (path==='/api/billing/webhook' && request.method==='POST') return NextResponse.next();
  if (['/api/trk/open', '/api/trk/click', '/api/trk/unsubscribe', '/api/internal/email-jobs/process'].includes(path) || path.startsWith('/api/ses/') || path.startsWith('/api/cron/')) {
    return NextResponse.next(); // These endpoints enforce their own webhook/cron contracts.
  }
  try {
    if (getAuthMode() === 'users') {
      // Google navigates cross-site. The callback checks the live session, membership and single-use PKCE state.
      if (path === '/api/gmail/callback' && request.method === 'GET') return NextResponse.next();
      if (['/login', '/register', '/forgot-password', '/reset-password', '/verify-email'].includes(path) || path.startsWith('/api/auth/')) return NextResponse.next();
      const { requireUserSession } = await import('@/lib/auth/context');
      let session;
      try { session = await requireUserSession(request.headers); } catch {
        return (path.startsWith('/api/') || path.startsWith('/ui/')) ? NextResponse.json({ error: 'Authentication required' }, { status: 401 }) : NextResponse.redirect(new URL('/login', request.url));
      }
      if (path.startsWith('/api/')) {
        const site = request.headers.get('sec-fetch-site');
        const origin = request.headers.get('origin');
        if ((site && !['same-origin', 'none'].includes(site)) || (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin !== new URL(process.env.AUTH_URL || '').origin)) return new NextResponse('Untrusted request origin', { status: 403 });
        const allowed = (path === '/api/gmail/connect' && request.method === 'POST') || ['/api/billing', '/api/send', '/api/workspaces', '/api/account', '/api/generate-html', '/api/smtp-config', '/api/imap-config', '/api/test-all-connections', '/api/dashboard/contacts'].includes(path) || /^\/api\/campaign\/[0-9a-f-]+\/status$/i.test(path);
        if (!allowed && !/^\/api\/manage\/(campaigns|contacts|lists|templates|automation|inbox|suppression|composer|activity|accounts|analytics|campaign-report)$/.test(path)) return NextResponse.json({ error: 'Legacy integration is unavailable in user mode' }, { status: 403 });
        if (path === '/api/smtp-config') return NextResponse.json({ configured: false, persistenceMode: 'postgres', provider: 'smtp' });
        if (path === '/api/imap-config') return NextResponse.json({ configured: false });
      }
      // A stale selected membership never grants tenant access; route services recheck it.
      if (!session.user.emailVerified) return new NextResponse('Email verification required', { status: 403 });
      return NextResponse.next();
    }
  } catch { return new NextResponse('Authentication configuration unavailable', { status: 503 }); }
  const user = process.env.APP_AUTH_USER;
  const password = process.env.APP_AUTH_PASSWORD;
  if (!user || !password) {
    return new NextResponse('Configure ReachFlow operator access before use.', { status: 503 });
  }
  const header = request.headers.get('authorization') || '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    if (colon > 0 && equal(decoded.slice(0, colon), user) && equal(decoded.slice(colon + 1), password)) {
      // Browser credentials can accompany navigations; block cross-origin API requests,
      // including legacy GET mutations, while allowing authenticated non-browser clients.
      const site = request.headers.get('sec-fetch-site');
      if (path.startsWith('/api/') && site && !['same-origin', 'none'].includes(site)) {
        return new NextResponse('Untrusted request site', { status: 403 });
      }
      const origin = request.headers.get('origin');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== (process.env.AUTH_URL ? new URL(process.env.AUTH_URL).origin : request.nextUrl.origin)) {
        return new NextResponse('Untrusted request origin', { status: 403 });
      }
      return NextResponse.next();
    }
  }
  return new NextResponse('Operator authentication required', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="ReachFlow", charset="UTF-8"', 'Cache-Control': 'no-store' },
  });
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon).*)'] };
