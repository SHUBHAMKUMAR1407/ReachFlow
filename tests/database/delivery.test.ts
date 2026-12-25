import { approvedFixture } from './fixtures';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { getDatabase } from '../../src/lib/database/client';
import { encryptCredentials } from '../../src/lib/database/credentials';
import { enqueueEmailJob, claimEmailJob, beginEmailSend, completeEmailJob, failEmailJob, recoverExpiredLeases } from '../../src/lib/database/delivery';

const db = createTestDatabase();
process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
after(async () => { await db.$disconnect(); await getDatabase().$disconnect(); });

async function fixture(maxAttempts = 3) {
  const { workspace, user } = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(user.id, workspace.id, 'campaign:send');
  const accountId = randomUUID();
  const account = await db.emailAccount.create({ data: { id: accountId, workspaceId: workspace.id, name: 'Test', provider: 'SMTP',
    fromEmail: 'sender@example.invalid', encryptedCredentials: encryptCredentials({smtp:{ host: 'smtp.example.invalid', user: 'sender@example.invalid', pass: 'test', port: 587 }}, workspace.id, accountId), active: true } });
  const contact = await db.contact.create({ data: { workspaceId: workspace.id, email: 'recipient@example.invalid', normalizedEmail: 'recipient@example.invalid' } });
  const campaign = await db.campaign.create({ data: { workspaceId: workspace.id, name: 'Test', status: 'RUNNING',
    emailAccountId: account.id, requestKey: randomUUID(), contentHash: 'a'.repeat(64), subject: 'Test', htmlContent: '<p>Test</p>' } });
  const recipient = await db.campaignRecipient.create({ data: { workspaceId: workspace.id, campaignId: campaign.id, consentAt:new Date(), contactId: contact.id, normalizedEmail: contact.normalizedEmail } });
  await approvedFixture(db,workspace.id,accountId);
  const input = { campaignRecipientId: recipient.id, emailAccountId: account.id, maxAttempts };
  const job = await enqueueEmailJob(ctx, input);
  return { workspace, user, ctx, account, contact, recipient, input, job };
}

async function expire(id: string) {
  await db.emailJob.update({ where: { id }, data: { leaseExpiresAt: new Date(0) } });
}

test('duplicate enqueue and concurrent claims preserve one delivery and one winning lease', async () => {
  const f = await fixture();
  const duplicates = await Promise.all(Array.from({ length: 8 }, () => enqueueEmailJob(f.ctx, f.input)));
  assert.ok(duplicates.every(job => job.id === f.job.id && job.deliveryId === f.job.deliveryId));
  const firstEnqueues = await Promise.all(Array.from({ length: 8 }, () => enqueueEmailJob(f.ctx, { ...f.input, stepKey: 'concurrent-first' })));
  assert.equal(new Set(firstEnqueues.map(job => job.id)).size, 1);
  assert.equal(new Set(firstEnqueues.map(job => job.deliveryId)).size, 1);
  const claims = await Promise.all(Array.from({ length: 12 }, () => claimEmailJob(f.job.id)));
  const winners = claims.filter(job => job !== null);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].attemptCount, 1);
  assert.equal(await db.deliveryAttempt.count({ where: { emailJobId: f.job.id } }), 1);
  assert.equal(await beginEmailSend(f.job.id, randomUUID()), null);
});

test('claimed expiry safely retries with a new fence; stale owners cannot finish', async () => {
  const f = await fixture(2);
  const first = await claimEmailJob(f.job.id);
  assert.ok(first?.leaseToken);
  await expire(f.job.id);
  await recoverExpiredLeases();
  const second = await claimEmailJob(f.job.id);
  assert.ok(second?.leaseToken);
  assert.notEqual(first.leaseToken, second.leaseToken);
  assert.equal(await beginEmailSend(f.job.id, first.leaseToken), null);
  assert.equal((await beginEmailSend(f.job.id, second.leaseToken))?.status, 'SENDING');
  assert.equal(await completeEmailJob(f.job.id, first.leaseToken), null);
  const completed = await Promise.all(Array.from({ length: 8 }, () => completeEmailJob(f.job.id, second.leaseToken!, 'provider-id')));
  assert.equal(completed.filter(Boolean).length, 1);
  assert.equal(await db.emailEvent.count({ where: { workspaceId: f.workspace.id, dedupKey: `sent:${f.job.deliveryId}`, type: 'SENT' } }), 1);
  const history = await db.deliveryAttempt.findMany({ where: { emailJobId: f.job.id }, orderBy: { attemptNumber: 'asc' } });
  assert.deepEqual(history.map(attempt => attempt.status), ['EXPIRED', 'SENT']);
});

test('sending lease expiry becomes UNCERTAIN and never automatically retries', async () => {
  const f = await fixture();
  const claimed = await claimEmailJob(f.job.id);
  assert.ok(claimed?.leaseToken);
  assert.equal((await beginEmailSend(f.job.id, claimed.leaseToken))?.status, 'SENDING');
  await expire(f.job.id);
  await Promise.all([recoverExpiredLeases(), recoverExpiredLeases()]);
  assert.equal((await db.emailJob.findUniqueOrThrow({ where: { id: f.job.id } })).status, 'UNCERTAIN');
  assert.equal(await claimEmailJob(f.job.id), null);
  assert.equal(await completeEmailJob(f.job.id, claimed.leaseToken), null);
  assert.equal((await db.deliveryAttempt.findFirstOrThrow({ where: { emailJobId: f.job.id } })).status, 'UNCERTAIN');
});

test('retry is bounded and ambiguous provider failure cannot opt into retry alone', async () => {
  const f = await fixture(1);
  const claimed = await claimEmailJob(f.job.id);
  assert.ok(claimed?.leaseToken);
  assert.equal((await failEmailJob(f.job.id, claimed.leaseToken, { errorCode: 'TEMPORARY', retryable: true }))?.status, 'FAILED');
  assert.equal(await claimEmailJob(f.job.id), null);
  const g = await fixture();
  const other = await claimEmailJob(g.job.id);
  assert.ok(other?.leaseToken);
  await beginEmailSend(g.job.id, other.leaseToken);
  assert.equal((await failEmailJob(g.job.id, other.leaseToken, { errorCode: 'TIMEOUT', retryable: true }))?.status, 'UNCERTAIN');
});

test('suppression committed after claim prevents provider-send transition', async () => {
  const f = await fixture();
  const claimed = await claimEmailJob(f.job.id);
  assert.ok(claimed?.leaseToken);
  await db.suppressionEntry.create({ data: { workspaceId: f.workspace.id, normalizedEmail: f.contact.normalizedEmail, reason: 'MANUAL' } });
  assert.equal((await beginEmailSend(f.job.id, claimed.leaseToken))?.status, 'SUPPRESSED');
  assert.equal(await completeEmailJob(f.job.id, claimed.leaseToken), null);
});

test('enqueue revalidates membership and rejects cross-workspace input', async () => {
  const a = await fixture();
  const b = await fixture();
  await assert.rejects(enqueueEmailJob(a.ctx, b.input));
  await db.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId: a.workspace.id, userId: a.user.id } } });
  await assert.rejects(enqueueEmailJob(a.ctx, a.input));
});

test('an exhausted workspace quota holds an already-claimed job without recording a provider call', async()=>{
  const {defaults}=await import('../../src/lib/billing/catalog');
  const {usage}=await import('../../src/lib/billing/usage');
  const first=await fixture();
  const workspaceId=first.workspace.id;
  const account=await db.billingAccount.create({data:{workspaceId,plan:'ENTERPRISE',status:'active',periodEnd:new Date(Date.now()+86400000)}});
  const enterprise=defaults[4];
  const cap={...enterprise,limits:{...enterprise.limits,emails:1}};
  await db.billingPlan.create({data:{key:enterprise.key,config:cap}});
  try {
    const campaignId=first.recipient.campaignId;
    const contact=await db.contact.create({data:{workspaceId,email:'second@example.invalid',normalizedEmail:'second@example.invalid'}});
    const recipient=await db.campaignRecipient.create({data:{workspaceId,campaignId,contactId:contact.id,
      normalizedEmail:contact.normalizedEmail,consentAt:new Date()}});
    const extra=await enqueueEmailJob(first.ctx,{...first.input,campaignRecipientId:recipient.id});
    const held=await claimEmailJob(extra.id);
    const admitted=await claimEmailJob(first.job.id);
    assert.ok(held?.leaseToken && admitted?.leaseToken);
    assert.ok(await beginEmailSend(first.job.id,admitted.leaseToken));
    assert.equal(await beginEmailSend(extra.id,held.leaseToken),null);
    assert.equal((await usage(db,workspaceId)).emails,1);
    const queued=await db.emailJob.findUniqueOrThrow({where:{id:extra.id}});
    assert.equal(queued.status,'RETRY');
    assert.equal(queued.attemptCount,0);
    assert.equal(queued.lastErrorCode,'PLAN_LIMIT');
    assert.equal(await db.deliveryAttempt.count({where:{emailJobId:extra.id}}),0);
    assert.equal(await claimEmailJob(extra.id),null);
  } finally {
    await db.billingAccount.delete({where:{workspaceId:account.workspaceId}});
    await db.billingPlan.delete({where:{key:enterprise.key}});
  }
});
