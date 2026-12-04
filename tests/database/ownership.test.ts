import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { AuthorizationError, requirePermission, requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { getWorkspaceRepositories } from '../../src/lib/database/repositories';
import { encryptCredentials } from '../../src/lib/database/credentials';
import { randomUUID } from 'node:crypto';

const db = createTestDatabase();
after(() => db.$disconnect());

test('repositories scope reads, writes and credential exposure to live workspace membership', async () => {
  const a = await createWorkspaceFixture(db);
  const b = await createWorkspaceFixture(db);
  const ctxA = await requireWorkspaceMembership(a.user.id, a.workspace.id, 'workspace:read', db);
  const ctxB = await requireWorkspaceMembership(b.user.id, b.workspace.id, 'workspace:read', db);
  const repoA = getWorkspaceRepositories(ctxA, db);
  const repoB = getWorkspaceRepositories(ctxB, db);
  const foreignContact = await repoB.upsertContact({ email: 'shared@example.invalid', firstName: 'Foreign' });
  const localContact = await repoA.upsertContact({ email: 'SHARED@example.invalid', firstName: 'Local' });
  assert.notEqual(localContact.id, foreignContact.id);
  assert.equal(await repoA.findContact(foreignContact.id), null);
  assert.deepEqual((await repoA.listContacts(10)).map(contact => contact.id), [localContact.id]);
  assert.equal((await repoB.findContact(foreignContact.id))?.firstName, 'Foreign');
  const campaign = await db.campaign.create({ data: {
    workspaceId: b.workspace.id, name: 'Foreign campaign', requestKey: randomUUID(),
    contentHash: 'a'.repeat(64), subject: 'Synthetic subject', htmlContent: '<p>Synthetic</p>',
  } });
  assert.equal(await repoA.findCampaign(campaign.id), null);
  assert.equal(await repoA.getCampaignStatus(campaign.id), null);
  assert.equal((await repoB.findCampaign(campaign.id))?.id, campaign.id);
  for (const fixture of [a, b]) {
    const id = randomUUID();
    await db.emailAccount.create({ data: {
      id, workspaceId: fixture.workspace.id, name: 'Synthetic SMTP', provider: 'SMTP',
      fromEmail: 'sender@example.invalid',
      encryptedCredentials: encryptCredentials({ password: 'synthetic-test-only' }, fixture.workspace.id, id),
    } });
  }
  const accounts = await repoA.listEmailAccounts();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].workspaceId, a.workspace.id);
  assert.equal(Object.hasOwn(accounts[0], 'encryptedCredentials'), false);
  await db.workspaceMember.delete({ where: { id: a.member.id } });
  await assert.rejects(repoA.findContact(localContact.id), AuthorizationError);
  await assert.rejects(repoA.listContacts(), AuthorizationError);
  await assert.rejects(repoA.findCampaign(campaign.id), AuthorizationError);
  await assert.rejects(repoA.getCampaignStatus(campaign.id), AuthorizationError);
  await assert.rejects(repoA.listEmailAccounts(), AuthorizationError);
  await assert.rejects(repoA.upsertContact({ email: 'revoked@example.invalid' }), AuthorizationError);
});

test('authorization checks tenant membership and rechecks role changes and revocation', async () => {
  const a = await createWorkspaceFixture(db);
  const b = await createWorkspaceFixture(db);
  await assert.rejects(requireWorkspaceMembership(a.user.id, b.workspace.id, 'workspace:read', db), AuthorizationError);
  const context = await requireWorkspaceMembership(a.user.id, a.workspace.id, 'members:manage', db);
  await requirePermission(context, 'members:manage', db);
  await db.workspaceMember.update({ where: { id: a.member.id }, data: { role: 'MEMBER' } });
  await assert.rejects(requirePermission(context, 'members:manage', db), AuthorizationError);
  await requirePermission(context, 'workspace:read', db);
  await db.workspaceMember.delete({ where: { id: a.member.id } });
  await assert.rejects(requirePermission(context, 'workspace:read', db), AuthorizationError);
});

test('PostgreSQL rejects cross-workspace contact-list foreign keys', async () => {
  const a = await createWorkspaceFixture(db);
  const b = await createWorkspaceFixture(db);
  const contact = await db.contact.create({ data: { workspaceId: a.workspace.id, email: 'contact@example.invalid', normalizedEmail: 'contact@example.invalid' } });
  const localList = await db.contactList.create({ data: { workspaceId: a.workspace.id, name: 'Local' } });
  const foreignList = await db.contactList.create({ data: { workspaceId: b.workspace.id, name: 'Foreign' } });
  await db.contactListMember.create({ data: { workspaceId: a.workspace.id, contactId: contact.id, contactListId: localList.id } });
  await assert.rejects(db.contactListMember.create({ data: { workspaceId: a.workspace.id, contactId: contact.id, contactListId: foreignList.id } }), { code: 'P2003' });
  await assert.rejects(db.contactListMember.create({ data: { workspaceId: b.workspace.id, contactId: contact.id, contactListId: foreignList.id } }), { code: 'P2003' });
  assert.equal(await db.contactListMember.count({ where: { workspaceId: b.workspace.id } }), 0);
});

test('contact uniqueness belongs to a workspace', async () => {
  const a = await createWorkspaceFixture(db);
  const b = await createWorkspaceFixture(db);
  const data = { email: 'same@example.invalid', normalizedEmail: 'same@example.invalid' };
  await db.contact.create({ data: { ...data, workspaceId: a.workspace.id } });
  await db.contact.create({ data: { ...data, workspaceId: b.workspace.id } });
  await assert.rejects(db.contact.create({ data: { ...data, workspaceId: a.workspace.id } }), { code: 'P2002' });
});
