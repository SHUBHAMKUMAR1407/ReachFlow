import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { grants, roles, type Permission } from '../../src/lib/auth/permissions';
import { acceptInvitation, changeMember, deleteWorkspace, inviteMember, revokeInvitation, saveBrand, teamData, transferOwnership } from '../../src/lib/auth/workspaces';
import { AuthorizationError, requirePermission, requireWorkspaceMembership } from '../../src/lib/database/authorization';

process.env.AUTH_URL = 'http://localhost:3000';
const db = createTestDatabase();
after(() => db.$disconnect());

async function fixture() {
  const a = await createWorkspaceFixture(db), b = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(a.user.id, a.workspace.id, 'workspace:read', db);
  await db.user.update({ where: { id: b.user.id }, data: { emailVerified: true } });
  return { a, b, ctx };
}

test('all live database grants match the six roles and reject foreign memberships', async () => {
  const { a,b,ctx } = await fixture();
  const expected: Partial<Record<Permission,readonly string[]>> = {
    'workspace:delete':['OWNER'], 'workspace:transfer':['OWNER'],
    'members:manage':['OWNER','ADMIN'], 'account:manage':['OWNER','ADMIN'],
    'contacts:write':['OWNER','ADMIN','MANAGER'], 'automation:write':['OWNER','ADMIN','MANAGER'],
    'campaign:write':['OWNER','ADMIN','MANAGER','EDITOR'], 'campaign:send':['OWNER','ADMIN','MANAGER'],
    'reports:export':['OWNER','ADMIN','ANALYST'], 'delivery:read':['OWNER','ADMIN'],
  };
  for (const [permission,actors] of Object.entries(expected)) assert.deepEqual(grants[permission as Permission],actors);
  for (const role of roles) {
    await db.workspaceMember.update({ where: { id: a.member.id }, data: { role } });
    for (const permission of Object.keys(grants) as Permission[]) {
      const allowed: readonly string[] = grants[permission];
      if (allowed.includes(role)) await requirePermission(ctx, permission, db);
      else await assert.rejects(requirePermission(ctx, permission, db), AuthorizationError);
    }
    await assert.rejects(requireWorkspaceMembership(a.user.id,b.workspace.id,'workspace:read',db));
  }
  await assert.rejects(teamData(ctx, '', db));
  await assert.rejects(saveBrand(ctx, { timezone:'UTC' }, db));
});

test('invitation rotation, verified decline, expiry and revocation prevent replay', async () => {
  const { a,b,ctx } = await fixture();
  let raw = '';
  const invite = () => inviteMember(ctx,b.user.email,'EDITOR',async message => {
    raw = new URL(message.url).searchParams.get('invitation')!;
  },db);
  await invite();
  const first = raw;
  const next = await invite();
  await assert.rejects(acceptInvitation(b.user.id,first,db));
  await revokeInvitation(ctx,next.id,db);
  await assert.rejects(acceptInvitation(b.user.id,raw,db));
  await invite();
  await assert.rejects(acceptInvitation(a.user.id,raw,db,true));
  await acceptInvitation(b.user.id,raw,db,true);
  await assert.rejects(acceptInvitation(b.user.id,raw,db));
  const expired = await invite();
  await db.workspaceInvitation.update({where:{id:expired.id},data:{expiresAt:new Date(0)}});
  await assert.rejects(acceptInvitation(b.user.id,raw,db));
  await invite();
  await acceptInvitation(b.user.id,raw,db);
  await requireWorkspaceMembership(b.user.id,ctx.workspaceId,'campaign:write',db);
  await assert.rejects(requireWorkspaceMembership(b.user.id,ctx.workspaceId,'campaign:send',db));
  const team = await teamData(ctx,'invitation.declined',db);
  assert.equal(team.logs.length,1);
  assert.equal(JSON.stringify(team).includes('tokenHash'),false);
});

test('ownership, removal, stale grants, scoped branding and confirmed deletion', async () => {
  const { a,b,ctx } = await fixture();
  const workspaceId = ctx.workspaceId;
  const target = await db.workspaceMember.create({data:{workspaceId,userId:b.user.id,role:'ADMIN'}});
  const admin = await requireWorkspaceMembership(b.user.id,workspaceId,'members:manage',db);
  await assert.rejects(changeMember(admin,ctx.memberId,'REMOVE',db));
  await assert.rejects(changeMember(ctx,b.member.id,'EDITOR',db));
  await assert.rejects(deleteWorkspace(admin,a.workspace.name,db));
  await assert.rejects(saveBrand(ctx,{timezone:'UTC',logo:'https://example.invalid/tracker'},db));
  await saveBrand(ctx,{timezone:'Asia/Kolkata',brand:'Studio',color:'#123456'},db);
  assert.equal((await db.workspace.findUniqueOrThrow({where:{id:workspaceId}})).preferences?.valueOf() instanceof Object,true);
  assert.match(JSON.stringify((await db.workspace.findUniqueOrThrow({where:{id:workspaceId}})).preferences), /Studio/);
  await transferOwnership(ctx,target.id,db);
  await assert.rejects(deleteWorkspace(ctx,a.workspace.name,db));
  const owner = await requireWorkspaceMembership(b.user.id,workspaceId,'workspace:delete',db);
  await changeMember(owner,ctx.memberId,'DISABLE',db);
  await assert.rejects(requirePermission(ctx,'workspace:read',db));
  await changeMember(owner,ctx.memberId,'ENABLE',db);
  await requirePermission(ctx,'members:manage',db);
  await changeMember(owner,ctx.memberId,'VIEWER',db);
  await assert.rejects(requirePermission(ctx,'campaign:send',db));
  await changeMember(owner,ctx.memberId,'REMOVE',db);
  await assert.rejects(requirePermission(ctx,'workspace:read',db));
  await assert.rejects(deleteWorkspace(owner,'wrong',db));
  await deleteWorkspace(owner,a.workspace.name,db);
  await assert.rejects(requirePermission(owner,'workspace:read',db));
  await requireWorkspaceMembership(b.user.id,b.workspace.id,'workspace:read',db);
  assert.equal((await db.workspace.findUniqueOrThrow({where:{id:workspaceId}})).sendingPaused,true);
});
