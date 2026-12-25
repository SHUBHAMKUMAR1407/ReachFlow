import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { getOverview, getCampaigns, getRecords, rangeDays, pageNumber } from '../../src/lib/dashboard/queries';
import { importDashboardContacts } from '../../src/lib/dashboard/contacts';
import { encryptCredentials } from '../../src/lib/database/credentials';
const db = createTestDatabase();
after(() => db.$disconnect());
async function fixture() {
  const f = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(f.user.id, f.workspace.id, 'workspace:read', db);
  return { ...f, ctx };
}
test('new workspace analytics are zeros with bounded date and pagination inputs', async () => {
  const f = await fixture();
  const data = await getOverview(f.ctx, 7, db, new Date('2026-12-04T12:00:00Z'));
  assert.equal(data.metrics.sent, 0); assert.equal(data.metrics.openRate, 0); assert.equal(data.metrics.delivered, 0);
  assert.equal(data.series.length, 7); assert.ok(data.series.every(row => row.sent === 0));
  assert.equal(data.from, '2026-11-28T00:00:00.000Z');
  assert.equal(rangeDays('7'), 7); assert.equal(rangeDays('90'), 90); assert.equal(rangeDays('999'), 30);
  assert.equal(pageNumber('-1'), 1); assert.equal(pageNumber('10001'), 1);
});
test('analytics deduplicate messages, separate SES deliveries, filter dates and isolate tenants', async () => {
  const f = await fixture(), foreign = await fixture(), now = new Date('2026-12-04T12:00:00Z');
  async function populate(target: typeof f, count: number) {
    const workspaceId = target.workspace.id;
    const accountId = randomUUID();
    const account = await db.emailAccount.create({ data: { id: accountId, workspaceId, name: 'Fictional', provider: 'SMTP', fromEmail: 'sender@example.invalid', encryptedCredentials: encryptCredentials({ host: 'example.invalid', user: 'fictional', pass: 'offline-test', port: 587 }, workspaceId, accountId) } });
    const campaign = await db.campaign.create({ data: { workspaceId, name: 'Analytics fixture', status: 'RUNNING', requestKey: randomUUID(), contentHash: 'a'.repeat(64), subject: 'Fictional', htmlContent: '<p>Offline</p>' } });
    const jobs = [];
    for (let i = 0; i < count; i++) {
      const contact = await db.contact.create({ data: { workspaceId, email: `contact${i}@example.invalid`, normalizedEmail: `contact${i}@example.invalid` } });
      const recipient = await db.campaignRecipient.create({ data: { workspaceId, campaignId: campaign.id, contactId: contact.id, normalizedEmail: contact.email } });
      jobs.push(await db.emailJob.create({ data: { workspaceId, campaignRecipientId: recipient.id, emailAccountId: account.id, status: 'SENT', sentAt: new Date('2026-12-03T10:00:00Z') } }));
    }
    return { campaign, jobs, account };
  }
  const local = await populate(f, 2); await populate(foreign, 5);
  const job = local.jobs[0];
  for (const type of ['OPENED', 'OPENED', 'CLICKED', 'REPLIED', 'DELIVERED'] as const) {
    await db.emailEvent.create({ data: { workspaceId: f.workspace.id, emailJobId: job.id, campaignRecipientId: job.campaignRecipientId, type, provider: 'ses', dedupKey: randomUUID(), occurredAt: new Date('2026-12-04T10:00:00Z') } });
  }
  await db.emailEvent.create({ data: { workspaceId: f.workspace.id, emailJobId: local.jobs[1].id, type: 'DELIVERED', provider: 'smtp', dedupKey: randomUUID(), occurredAt: now } });
  await db.emailJob.create({ data: { workspaceId: f.workspace.id, emailAccountId: local.account.id, campaignRecipientId: job.campaignRecipientId, stepKey: 'older-follow-up', status: 'SENT', sentAt: new Date('2026-10-20T10:00:00Z') } });
  const data = await getOverview(f.ctx, 7, db, now);
  assert.equal(data.metrics.sent, 2); assert.equal(data.metrics.opened, 1); assert.equal(data.metrics.delivered, 1);
  assert.equal(data.metrics.openRate, 50); assert.equal(data.metrics.clickRate, 50); assert.equal(data.metrics.replyRate, 50);
  assert.equal(data.metrics.activeCampaigns, 1); assert.equal(data.series.reduce((sum, row) => sum + row.sent, 0), 2);
  assert.equal((await getOverview(f.ctx, 90, db, now)).metrics.sent, 3);
  const campaigns = await getCampaigns(f.ctx, 1, db);
  assert.equal(campaigns.total, 1); assert.equal(campaigns.rows[0].sent, 2); assert.equal(campaigns.rows[0].openRate, 50);
  assert.equal((await getRecords(f.ctx, 'contacts', 1, db)).total, 2);
});
test('dashboard import is atomic, scoped, audited and cannot clear suppression', async () => {
  const f = await fixture(), foreign = await fixture();
  await importDashboardContacts(f.ctx, [{ email: 'import@example.invalid', suppressed: 'TRUE', workspaceId: foreign.workspace.id }], db);
  await importDashboardContacts(f.ctx, [{ email: 'import@example.invalid', suppressed: 'FALSE' }], db);
  assert.equal(await db.contact.count({ where: { workspaceId: foreign.workspace.id } }), 0);
  assert.equal((await db.suppressionEntry.findFirstOrThrow({ where: { workspaceId: f.workspace.id } })).active, true);
  assert.equal(await db.emailJob.count({ where: { workspaceId: f.workspace.id } }), 0);
  assert.equal(await db.auditLog.count({ where: { workspaceId: f.workspace.id, action: 'contacts.imported' } }), 2);
  await assert.rejects(importDashboardContacts(f.ctx, [{ email: 'atomic@example.invalid' }, { email: 'invalid' }], db));
  assert.equal(await db.contact.count({ where: { workspaceId: f.workspace.id, normalizedEmail: 'atomic@example.invalid' } }), 0);
});
test('revoked membership cannot read dashboard data or import contacts', async () => {
  const f = await fixture();
  await db.workspaceMember.delete({ where: { id: f.member.id } });
  await assert.rejects(getOverview(f.ctx, 7, db));
  await assert.rejects(getCampaigns(f.ctx, 1, db));
  await assert.rejects(getRecords(f.ctx, 'contacts', 1, db));
  await assert.rejects(importDashboardContacts(f.ctx, [{ email: 'no@example.invalid' }], db));
});
