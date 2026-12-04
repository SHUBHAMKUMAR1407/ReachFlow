import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createTestDatabase } from './fixtures';
import { createReachFlowAuth } from '../../src/lib/auth/server';
import { consumeAuthLimit } from '../../src/lib/auth/rate-limit';
import { acceptInvitation, changeMember, createWorkspace, inviteMember, transferOwnership } from '../../src/lib/auth/workspaces';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import type { AuthMail } from '../../src/lib/auth/mail';

process.env.AUTH_SECRET = randomBytes(32).toString('hex');
process.env.AUTH_URL = 'http://localhost:3000';
delete process.env.AUTH_GOOGLE_ID;
delete process.env.AUTH_GOOGLE_SECRET;

test('registration, verification, login, session expiry/revocation and single-use reset use real PostgreSQL', async () => {
  const db = createTestDatabase();
  const messages: AuthMail[] = [];
  const auth = createReachFlowAuth(db, async mail => { messages.push(mail); });
  const email = `auth-${randomUUID()}@example.invalid`, password = 'fictional-long-password!47';
  const headers = { 'content-type': 'application/json', origin: process.env.AUTH_URL! };
  async function request(path: string, body?: Record<string, unknown>, cookie?: string) {
    return auth.handler(new Request(`http://localhost:3000/api/auth/${path}`, { method: body ? 'POST' : 'GET',
      headers: { ...headers, ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  }
  try {
    const signup = await request('sign-up/email', { name: 'Fictional Auth User', email, password });
    assert.equal(signup.status, 200, await signup.clone().text());
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    assert.equal(user.emailVerified, false);
    assert.equal(await db.workspaceMember.count({ where: { userId: user.id, role: 'OWNER' } }), 1);
    const credential = await db.account.findFirstOrThrow({ where: { userId: user.id } });
    assert.notEqual(credential.password, password);
    assert.ok(credential.password && credential.password.length > 64);
    assert.equal((await request('sign-in/email', { email, password })).status, 403);
    assert.equal(messages.length, 1);
    const verification = new URL(messages[0].url).searchParams.get('token')!;
    assert.equal((await request(`verify-email?token=${encodeURIComponent(verification)}`)).status, 200);
    assert.equal((await request(`verify-email?token=${encodeURIComponent(verification + 'tampered')}`)).status, 401);
    const login = await request('sign-in/email', { email, password, activeWorkspaceId: randomUUID() });
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.match(login.headers.get('set-cookie') || '', /httponly/i);
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    assert.equal(session?.user.id, user.id);
    const ownMember = await db.workspaceMember.findFirstOrThrow({ where: { userId: user.id } });
    assert.equal(session?.session.activeWorkspaceId, ownMember.workspaceId);
    await db.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await auth.api.getSession({ headers: new Headers({ cookie }) }), null);
    const login2 = await request('sign-in/email', { email, password });
    const cookie2 = login2.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.equal((await request('request-password-reset', { email, redirectTo: 'http://localhost:3000/reset-password' })).status, 200);
    const reset = new URL(messages.at(-1)!.url).searchParams.get('token')!;
    const records = await db.verification.findMany();
    assert.ok(records.every(record => !record.identifier.includes(reset)), 'reset identifier is hashed');
    const newPassword = 'a-different-fictional-passphrase!';
    const resets = await Promise.all([request('reset-password', { token: reset, newPassword }), request('reset-password', { token: reset, newPassword })]);
    assert.equal(resets.filter(response => response.ok).length, 1, 'reset token can be consumed only once under concurrency');
    assert.equal(await auth.api.getSession({ headers: new Headers({ cookie: cookie2 }) }), null);
    assert.equal((await request('sign-in/email', { email, password })).status, 401);
    const login3 = await request('sign-in/email', { email, password: newPassword });
    assert.equal(login3.status, 200);
    const cookie3 = login3.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.equal((await request('sign-out', {}, cookie3)).status, 200);
    assert.equal(await auth.api.getSession({ headers: new Headers({ cookie: cookie3 }) }), null);
  } finally { await db.$disconnect(); }
});

test('auth limiter is atomic across concurrent callers and expires durably', async () => {
  const db = createTestDatabase();
  try {
    const identity = randomUUID();
    const admitted = await Promise.all(Array.from({ length: 20 }, () => consumeAuthLimit('test-auth', identity, 4, 600, db)));
    assert.equal(admitted.filter(Boolean).length, 4);
    assert.equal(await consumeAuthLimit('test-auth', randomUUID(), 4, 600, db), true);
    await db.authRateBucket.updateMany({ data: { windowStart: new Date(Date.now() - 601000) } });
    assert.equal(await consumeAuthLimit('test-auth', identity, 4, 600, db), true);
  } finally { await db.$disconnect(); }
});

test('invitations bind verified email and workspace; roles and ownership remain protected', async () => {
  const db = createTestDatabase();
  try {
    const owner = await db.user.create({ data: { email: `owner-${randomUUID()}@example.invalid`, emailVerified: true } });
    const invitee = await db.user.create({ data: { email: `member-${randomUUID()}@example.invalid`, emailVerified: true } });
    const outsider = await db.user.create({ data: { email: `outsider-${randomUUID()}@example.invalid`, emailVerified: true } });
    const workspace = await createWorkspace(owner.id, 'Fictional secure workspace', db);
    const ctx = await requireWorkspaceMembership(owner.id, workspace.id, 'workspace:read', db);
    const messages: AuthMail[] = [];
    await inviteMember(ctx, invitee.email, 'MEMBER', async mail => { messages.push(mail); }, db);
    const raw = new URL(messages[0].url).searchParams.get('invitation')!;
    assert.ok((await db.workspaceInvitation.findMany()).every(item => item.tokenHash !== raw));
    await assert.rejects(acceptInvitation(outsider.id, raw, db));
    await db.user.update({ where: { id: invitee.id }, data: { emailVerified: false } });
    await assert.rejects(acceptInvitation(invitee.id, raw, db));
    await db.user.update({ where: { id: invitee.id }, data: { emailVerified: true } });
    await acceptInvitation(invitee.id, raw, db);
    await assert.rejects(acceptInvitation(invitee.id, raw, db));
    const member = await db.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: invitee.id } } });
    const memberCtx = await requireWorkspaceMembership(invitee.id, workspace.id, 'workspace:read', db);
    await assert.rejects(inviteMember(memberCtx, outsider.email, 'ADMIN', async () => {}, db));
    await assert.rejects(changeMember(ctx, ctx.memberId, 'REMOVE', db));
    await assert.rejects(transferOwnership(memberCtx, ctx.memberId, db));
    await transferOwnership(ctx, member.id, db);
    assert.equal(await db.workspaceMember.count({ where: { workspaceId: workspace.id, role: 'OWNER' } }), 1);
    await assert.rejects(changeMember(ctx, member.id, 'REMOVE', db));
    const unrelated = await createWorkspace(outsider.id, 'Other workspace', db);
    await assert.rejects(requireWorkspaceMembership(invitee.id, unrelated.id, 'workspace:read', db));
    const currentOwner = await requireWorkspaceMembership(invitee.id, workspace.id, 'members:manage', db);
    await changeMember(currentOwner, ctx.memberId, 'REMOVE', db);
    assert.equal(await db.workspaceMember.count({ where: { id: ctx.memberId } }), 0);
    const transferAudit = await db.auditLog.findFirstOrThrow({ where: { workspaceId: workspace.id, action: 'workspace.ownership.transferred' } });
    assert.equal(transferAudit.actorUserId, owner.id);
    assert.equal(transferAudit.actorMemberId, null);
    await inviteMember(currentOwner, outsider.email, 'MEMBER', async mail => { messages.push(mail); }, db);
    const expired = new URL(messages.at(-1)!.url).searchParams.get('invitation')!;
    await db.workspaceInvitation.updateMany({ where: { workspaceId: workspace.id, acceptedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(acceptInvitation(outsider.id, expired, db));
  } finally { await db.$disconnect(); }
});

test('HTTPS sessions set secure cookies and reject cross-origin credential requests', async () => {
  const db = createTestDatabase();
  const previous = process.env.AUTH_URL;
  process.env.AUTH_URL = 'https://reachflow.example';
  try {
    const auth = createReachFlowAuth(db, async () => {});
    const email = `secure-${randomUUID()}@example.invalid`, password = 'fictional-secure-passphrase-77!';
    const payload = { name: 'Fictional HTTPS User', email, password };
    const headers = { origin: 'https://reachflow.example', 'content-type': 'application/json' };
    const signup = await auth.handler(new Request('https://reachflow.example/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify(payload) }));
    assert.equal(signup.status, 200);
    await db.user.update({ where: { email }, data: { emailVerified: true } });
    const login = await auth.handler(new Request('https://reachflow.example/api/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email, password }) }));
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie') || '', /; Secure/i);
    assert.match(login.headers.get('set-cookie') || '', /; HttpOnly/i);
    const hostile = await auth.handler(new Request('https://reachflow.example/api/auth/sign-in/email', { method: 'POST', headers: { ...headers, origin: 'https://attacker.invalid' }, body: JSON.stringify({ email, password }) }));
    assert.equal(hostile.status, 403);
  } finally { process.env.AUTH_URL = previous; await db.$disconnect(); }
});
