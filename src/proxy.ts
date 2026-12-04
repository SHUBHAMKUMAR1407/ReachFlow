import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

function equal(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Temporary single-operator access control; replace with tenant auth in a later phase. */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (['/api/trk/open', '/api/trk/click', '/api/trk/unsubscribe'].includes(path) || path.startsWith('/api/ses/') || path.startsWith('/api/cron/')) {
    return NextResponse.next(); // These endpoints enforce their own webhook/cron contracts.
  }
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
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== request.nextUrl.origin) {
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
