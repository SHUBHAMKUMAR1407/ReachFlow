import { NextRequest, NextResponse } from 'next/server';
import { backendOrigin } from './backend-origin';

const authPages = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email'];

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith('/api/')) {
    const target = new URL(backendOrigin());
    target.pathname = path;
    target.search = request.nextUrl.search;
    return NextResponse.rewrite(target);
  }
  if (['GET','HEAD'].includes(request.method) && ['/', '/pricing', '/reachflow.svg', '/apple-touch-icon.png'].includes(path)) return NextResponse.next();
  const authPage = authPages.includes(path);
  const headers = new Headers();
  for (const name of ['cookie', 'authorization']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const check = (resource: string) => fetch(backendOrigin() + '/ui/' + resource, {
      headers, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    if (authPage) {
      const config = await check('config');
      if (config.ok && (await config.json()).mode === 'users') return NextResponse.next();
    }
    const result = await check('access');
    await result.arrayBuffer();
    if (result.status === 200) return NextResponse.next();
    const challenge = result.headers.get('www-authenticate');
    if (result.status === 401 && !challenge) return NextResponse.redirect(new URL('/login', request.url));
    return new NextResponse('Access unavailable', {
      status: result.status, headers: challenge ? { 'WWW-Authenticate': challenge } : {},
    });
  } catch {
    return new NextResponse('ReachFlow API unavailable', { status: 503 });
  }
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon).*)'] };
