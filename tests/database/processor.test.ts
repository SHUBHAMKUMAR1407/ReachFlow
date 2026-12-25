import { approvedFixture } from './fixtures';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { assertTestDatabaseUrl, createTestDatabase, createWorkspaceFixture } from './fixtures';
import { getDatabase } from '../../src/lib/database/client';
import { AuthorizationError, requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { createDatabaseCampaign, type DatabaseCampaignInput } from '../../src/lib/database/campaigns';
import { processDatabaseEmailJob, type ProviderFactory } from '../../src/lib/database/processor';
import { decryptCredentials } from '../../src/lib/database/credentials';
import type { EmailMessage } from '../../src/lib/email-providers/types';

process.env.DATABASE_URL = assertTestDatabaseUrl(process.env.REACHFLOW_TEST_DATABASE_URL);
process.env.TRACKING_SIGNING_SECRET = randomBytes(32).toString('hex');
process.env.NEXT_PUBLIC_BASE_URL = 'http://127.0.0.1:3000';
process.env.GEMINI_API_KEY = '';
const db = createTestDatabase();
after(async () => { await db.$disconnect(); await getDatabase().$disconnect(); });

function input(): DatabaseCampaignInput {
  return {
    subject: 'Hello {{firstName}}', htmlContent: '<p>Hello {{firstName}}</p>',
    recipients: [{ email: 'recipient@example.invalid', firstName: 'Synthetic' }],
    provider: 'smtp', fromEmail: 'sender@example.invalid',
    smtpConfig: { host: 'smtp.example.invalid', port: 587, user: 'sender@example.invalid', pass: 'synthetic-only-password' },
  };
}

async function fixture() {
  const result = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(result.user.id, result.workspace.id, 'campaign:send', db);
  return { ...result, ctx };
}

test('campaign persists encrypted sender and atomic outbox; duplicate key preserves identities', async () => {
  const { workspace, ctx } = await fixture();
  const requestKey = randomUUID();
  const first = await createDatabaseCampaign(ctx, input(), requestKey);
  const duplicate = await createDatabaseCampaign(ctx, input(), requestKey);
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.campaignId, first.campaignId);
  assert.deepEqual(duplicate.jobIds, first.jobIds);
  assert.equal(first.recipientCount, 1);
  const campaign = await db.campaign.findUniqueOrThrow({ where: { id: first.campaignId }, include: { recipients: true, emailAccount: true } });
  assert.equal(campaign.workspaceId, workspace.id);
  assert.equal(campaign.recipients.length, 1);
  const account = campaign.emailAccount!;
  assert.ok(account);
  assert.equal(account.encryptedCredentials.includes('synthetic-only-password'), false);
  assert.equal(JSON.parse(account.encryptedCredentials).version, 1);
  assert.deepEqual(decryptCredentials(account.encryptedCredentials, workspace.id, account.id), { smtp: input().smtpConfig });
  const job = await db.emailJob.findUniqueOrThrow({ where: { id: first.jobIds[0] } });
  assert.equal(job.campaignRecipientId, campaign.recipients[0].id);
  assert.equal(job.emailAccountId, account.id);
  assert.equal(job.status, 'PENDING');
  assert.equal(await db.emailAccount.count({ where: { workspaceId: workspace.id } }), 1);
  assert.equal(await db.campaign.count({ where: { workspaceId: workspace.id } }), 1);
  assert.equal(await db.emailJob.count({ where: { workspaceId: workspace.id } }), 1);
  await assert.rejects(createDatabaseCampaign(ctx, { ...input(), subject: 'Changed content' }, requestKey));
  assert.equal(await db.emailAccount.count({ where: { workspaceId: workspace.id } }), 1);
});

test('invalid recipient rolls back sender, campaign, contacts and all delivery jobs together', async () => {
  const { workspace, ctx } = await fixture();
  const invalid = input();
  // Deliberately violate the persisted scalar after the sender/campaign inserts.
  invalid.recipients = [
    { email: 'a-valid@example.invalid', firstName: 'Valid' },
    { email: 'z-invalid@example.invalid', firstName: {} as unknown as string },
  ];
  await assert.rejects(createDatabaseCampaign(ctx, invalid, randomUUID()));
  const where = { workspaceId: workspace.id };
  for (const count of await Promise.all([
    db.emailAccount.count({ where }), db.campaign.count({ where }), db.contact.count({ where }),
    db.campaignRecipient.count({ where }), db.emailJob.count({ where }), db.auditLog.count({ where }),
  ])) assert.equal(count, 0);
});

test('campaign creation rejects a context whose tenant membership was revoked', async () => {
  const a = await fixture();
  const b = await fixture();
  await assert.rejects(requireWorkspaceMembership(a.user.id, b.workspace.id, 'campaign:send', db), AuthorizationError);
  await db.workspaceMember.delete({ where: { id: b.member.id } });
  await assert.rejects(createDatabaseCampaign(b.ctx, input(), randomUUID()), AuthorizationError);
  assert.equal(await db.emailAccount.count({ where: { workspaceId: b.workspace.id } }), 0);
  assert.equal(await db.campaign.count({ where: { workspaceId: b.workspace.id } }), 0);
});

test('processor sends once on replay and persists only a hash of the unsubscribe bearer', async () => {
  const { ctx, workspace } = await fixture();
  const campaign = await createDatabaseCampaign(ctx, input(), randomUUID());
  const sender=await db.campaign.findUniqueOrThrow({where:{id:campaign.campaignId}});
  await approvedFixture(db,ctx.workspaceId,sender.emailAccountId!);
  const messages: EmailMessage[] = [];
  const factory: ProviderFactory = () => ({ async send(message) { messages.push(message); return { success: true, messageId: 'synthetic-message-id' }; } });
  assert.equal((await processDatabaseEmailJob(campaign.jobIds[0], factory)).status, 'sent');
  assert.equal((await processDatabaseEmailJob(campaign.jobIds[0], factory)).status, 'skipped');
  assert.equal(messages.length, 1);
  const match = messages[0].html.match(/http:\/\/127\.0\.0\.1:3000\/api\/trk\/unsubscribe\?token=([^"&<>]+)/);
  assert.ok(match, 'Fake provider should receive an unsubscribe bearer');
  const raw = decodeURIComponent(match[1]);
  const tokens = await db.unsubscribeToken.findMany({ where: { workspaceId: workspace.id } });
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].tokenHash, createHash('sha256').update(raw).digest('hex'));
  assert.equal(JSON.stringify(tokens).includes(raw), false);
  assert.equal((await db.emailJob.findUniqueOrThrow({ where: { id: campaign.jobIds[0] } })).status, 'SENT');
  assert.equal(await db.deliveryAttempt.count({ where: { emailJobId: campaign.jobIds[0] } }), 1);
  assert.equal(await db.emailEvent.count({ where: { workspaceId: workspace.id, type: 'SENT' } }), 1);
});

test('processor rechecks suppression immediately before sending and sends zero messages', async () => {
  const { ctx, workspace } = await fixture();
  const campaign = await createDatabaseCampaign(ctx, input(), randomUUID());
  const sender=await db.campaign.findUniqueOrThrow({where:{id:campaign.campaignId}});
  await approvedFixture(db,ctx.workspaceId,sender.emailAccountId!);
  await db.suppressionEntry.create({ data: { workspaceId: workspace.id, normalizedEmail: 'recipient@example.invalid', reason: 'MANUAL' } });
  let sends = 0;
  const factory: ProviderFactory = () => ({ async send() { sends++; return { success: true }; } });
  assert.equal((await processDatabaseEmailJob(campaign.jobIds[0], factory)).status, 'suppressed');
  assert.equal(sends, 0);
  assert.equal((await db.emailJob.findUniqueOrThrow({ where: { id: campaign.jobIds[0] } })).status, 'SUPPRESSED');
});

test('ambiguous fake provider outcome becomes UNCERTAIN and replay cannot resend', async () => {
  const { ctx } = await fixture();
  const campaign = await createDatabaseCampaign(ctx, input(), randomUUID());
  const sender=await db.campaign.findUniqueOrThrow({where:{id:campaign.campaignId}});
  await approvedFixture(db,ctx.workspaceId,sender.emailAccountId!);
  let sends = 0;
  const factory: ProviderFactory = () => ({ async send() { sends++; return { success: false, error: 'synthetic unknown outcome' }; } });
  assert.equal((await processDatabaseEmailJob(campaign.jobIds[0], factory)).status, 'uncertain');
  assert.equal((await processDatabaseEmailJob(campaign.jobIds[0], factory)).status, 'skipped');
  assert.equal(sends, 1);
  const job = await db.emailJob.findUniqueOrThrow({ where: { id: campaign.jobIds[0] } });
  assert.equal(job.status, 'UNCERTAIN');
  assert.equal(job.lastErrorCode, 'PROVIDER_OUTCOME_UNKNOWN');
  assert.equal(await db.deliveryAttempt.count({ where: { emailJobId: job.id, status: 'UNCERTAIN' } }), 1);
});
