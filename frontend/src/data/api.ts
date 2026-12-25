import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { permitted, type Permission } from '@/lib/auth/permissions';
import { backendOrigin } from '../backend-origin';
import type { PageData } from '../../../backend/src/app/ui/[resource]/route';

export type { PageData };
export class ManagementError extends Error {}
export class AuthorizationError extends Error {}

export async function readPage<K extends keyof PageData>(
  resource: K, params: URLSearchParams | Record<string, string> = {},
): Promise<PageData[K]> {
  const incoming = await headers();
  const credentials = new Headers();
  for (const name of ['cookie', 'authorization']) {
    const value = incoming.get(name);
    if (value) credentials.set(name, value);
  }
  const url = new URL('/ui/' + resource, backendOrigin());
  url.search = new URLSearchParams(params).toString();
  const result = await fetch(url, { headers: credentials, cache: 'no-store', redirect: 'manual' });
  if (result.status === 401) redirect('/login');
  if (result.status === 307) {
    const target = new URL(result.headers.get('location') || '/', url).pathname;
    if (['/login', '/onboarding', '/app'].includes(target)) redirect(target);
  }
  if (result.status === 403) throw new AuthorizationError();
  if (result.status === 400) throw new ManagementError((await result.json()).error);
  if (!result.ok) throw new Error('ReachFlow API unavailable (' + result.status + ')');
  return result.json();
}

export const getDashboardShellState = cache(() => readPage('shell'));
export const publicConfig = cache(() => readPage('config'));
const context = cache(() => readPage('context'));

export async function dashboardContext(permission: Permission = 'workspace:read') {
  const ctx = await context();
  if (ctx && !permitted(ctx.role, permission)) redirect('/app');
  return ctx;
}
