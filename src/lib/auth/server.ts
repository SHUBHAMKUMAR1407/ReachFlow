import { googleSetup } from '@/lib/google/config';
import 'server-only';
import { betterAuth } from 'better-auth/minimal';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { PrismaClient } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import { ensurePersonalWorkspace } from './workspaces';
import { sendAuthMail, type AuthMailTransport } from './mail';

export function createReachFlowAuth(database: PrismaClient, send: AuthMailTransport = sendAuthMail) {
  const secret = process.env.AUTH_SECRET;
  const url = new URL(process.env.AUTH_URL || '');
  if (!secret || secret.length < 32 || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('Configure secure authentication');
  const google = googleSetup().configured;
  if (send === sendAuthMail) {
    const transport = process.env.AUTH_EMAIL_TRANSPORT;
    if (transport !== 'smtp' && !(transport === 'capture' && process.env.NODE_ENV === 'development')) throw new Error('Configure transactional authentication mail');
  }
  return betterAuth({
    appName: 'ReachFlow', baseURL: url.origin, secret,
    database: prismaAdapter(database, { provider: 'postgresql', transaction: true }),
    trustedOrigins: [url.origin],
    logger: { disabled: true },
    advanced: {
      database: { generateId: 'uuid' },
      useSecureCookies: url.protocol === 'https:',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
      ipAddress: { ipAddressHeaders: [] },
    },
    session: { expiresIn: 7 * 86400, updateAge: 3600, freshAge: 900,
      cookieCache: { enabled: false },
      additionalFields: { activeWorkspaceId: { type: 'string', required: false, input: false } },
    },
    user: { deleteUser: { enabled: false }, changeEmail: { enabled: false } },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128,
      requireEmailVerification: true, autoSignIn: false, revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 1800,
      sendResetPassword: async ({ user, token }) => {
        const link = new URL('/reset-password', url.origin);
        link.searchParams.set('token', token);
        await send({ to: user.email, subject: 'Reset your ReachFlow password', url: link.toString() });
      },
    },
    emailVerification: { sendOnSignUp: true, sendOnSignIn: false, autoSignInAfterVerification: false, expiresIn: 3600,
      sendVerificationEmail: async ({ user, token }) => {
        const link = new URL('/verify-email', url.origin);
        link.searchParams.set('token', token);
        await send({ to: user.email, subject: 'Verify your ReachFlow email', url: link.toString() });
      },
    },
    socialProviders: google ? { google: { clientId: process.env.AUTH_GOOGLE_ID!.trim(), clientSecret: process.env.AUTH_GOOGLE_SECRET!.trim(),
      prompt: 'select_account',
      accessType: 'online',
    } } : {},
    // HTTP entry points use the atomic application limiter, including account buckets.
    rateLimit: { enabled: false },
    verification: { storeIdentifier: 'hashed' },
    databaseHooks: {
      user: { create: { after: async user => { await ensurePersonalWorkspace(user.id, database); } } },
      session: { create: { before: async session => {
        const member = await database.workspaceMember.findFirst({ where: { userId: session.userId, deactivatedAt: null, workspace: { deletedAt: null } }, orderBy: { createdAt: 'asc' } });
        return { data: { ...session, activeWorkspaceId: member?.workspaceId } };
      } } },
    },
  });
}

let instance: ReturnType<typeof createReachFlowAuth> | undefined;
export function getAuth() {
  return instance ??= createReachFlowAuth(getDatabase());
}
