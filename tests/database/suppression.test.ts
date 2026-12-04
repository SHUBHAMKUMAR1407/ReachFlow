import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { getDatabase } from '../../src/lib/database/client';
import { encryptCredentials } from '../../src/lib/database/credentials';
import { issueUnsubscribeToken, verifyUnsubscribeToken, processUnsubscribeToken, isEmailSuppressed, suppressEmail } from '../../src/lib/database/suppression';
import { recordProviderEvent, recordTrackingEvent } from '../../src/lib/database/events';

const db = createTestDatabase();
after(async () => { await db.$disconnect(); await getDatabase().$disconnect(); });

async function contactFixture() {
  const { workspace } = await createWorkspaceFixture(db);
  const contact = await db.contact.create({ data: { workspaceId: workspace.id, email: 'recipient@example.invalid', normalizedEmail: 'recipient@example.invalid' } });
  return { workspace, contact };
}

async function deliveryFixture() {
  const f = await contactFixture();
  const accountId = randomUUID();
  const account = await db.emailAccount.create({ data: {
    id: accountId, workspaceId: f.workspace.id, name: 'Synthetic account', provider: 'SMTP', fromEmail: 'sender@example.invalid',
    encryptedCredentials: encryptCredentials({ password: 'synthetic-only' }, f.workspace.id, accountId),
  } });
  const campaign = await db.campaign.create({ data: {
    workspaceId: f.workspace.id, name: 'Synthetic campaign', requestKey: randomUUID(), contentHash: 'a'.repeat(64), subject: 'Test', htmlContent: '<p>Test</p>',
  } });
  const recipient = await db.campaignRecipient.create({ data: {
    workspaceId: f.workspace.id, campaignId: campaign.id, contactId: f.contact.id, normalizedEmail: f.contact.normalizedEmail,
  } });
  const job = await db.emailJob.create({ data: { workspaceId: f.workspace.id, campaignRecipientId: recipient.id, emailAccountId: account.id } });
  return { ...f, recipient, job };
}

test('concurrent unsubscribe persists only a token digest and one suppression/history entry', async () => {
  const f = await contactFixture();
  const raw = await issueUnsubscribeToken(f.workspace.id, f.contact.id);
  assert.match(raw, /^[A-Za-z0-9_-]{43}$/);
  const tokenHash = createHash('sha256').update(raw).digest('hex');
  const before = await db.unsubscribeToken.findUniqueOrThrow({ where: { tokenHash } });
  assert.equal(before.contactId, f.contact.id);
  assert.equal(JSON.stringify(before).includes(raw), false);
  assert.equal(await verifyUnsubscribeToken(raw), true);
  assert.deepEqual(await db.unsubscribeToken.findUniqueOrThrow({ where: { tokenHash } }), before);
  const results = await Promise.all(Array.from({ length: 8 }, () => processUnsubscribeToken(raw)));
  assert.ok(results.every(result => result.status === 'ok'));
  const afterUse = await db.unsubscribeToken.findUniqueOrThrow({ where: { tokenHash } });
  assert.ok(afterUse.usedAt); assert.equal(afterUse.useCount, 1);
  assert.equal(await db.suppressionEntry.count({ where: { workspaceId: f.workspace.id, normalizedEmail: f.contact.normalizedEmail, active: true, reason: 'UNSUBSCRIBE' } }), 1);
  assert.equal(await db.emailEvent.count({ where: { workspaceId: f.workspace.id, contactId: f.contact.id, type: 'UNSUBSCRIBED' } }), 1);
  await processUnsubscribeToken(raw);
  assert.deepEqual(await db.unsubscribeToken.findUniqueOrThrow({ where: { tokenHash } }), afterUse);
});

test('persistent suppression normalizes addresses and isolates workspaces', async () => {
  const a = await contactFixture(); const b = await contactFixture();
  await getDatabase().$transaction(tx => suppressEmail(tx, a.workspace.id, ' Recipient@Example.Invalid ', 'MANUAL'));
  assert.equal(await db.$transaction(tx => isEmailSuppressed(tx, a.workspace.id, 'RECIPIENT@example.invalid')), true);
  assert.equal(await db.$transaction(tx => isEmailSuppressed(tx, b.workspace.id, b.contact.email)), false);
  await assert.rejects(issueUnsubscribeToken(a.workspace.id, b.contact.id));
  const raw = await issueUnsubscribeToken(b.workspace.id, b.contact.id);
  await processUnsubscribeToken(raw);
  assert.equal((await db.suppressionEntry.findUniqueOrThrow({ where: { workspaceId_normalizedEmail: { workspaceId: a.workspace.id, normalizedEmail: a.contact.normalizedEmail } } })).reason, 'MANUAL');
  assert.equal(await db.$transaction(tx => isEmailSuppressed(tx, b.workspace.id, b.contact.email)), true);
});

test('revoked, expired and unknown tokens cannot create suppression or history', async () => {
  const f = await contactFixture();
  const revoked = await issueUnsubscribeToken(f.workspace.id, f.contact.id);
  const expired = await issueUnsubscribeToken(f.workspace.id, f.contact.id);
  await db.unsubscribeToken.update({ where: { tokenHash: createHash('sha256').update(revoked).digest('hex') }, data: { revokedAt: new Date() } });
  await db.unsubscribeToken.update({ where: { tokenHash: createHash('sha256').update(expired).digest('hex') }, data: { expiresAt: new Date(0) } });
  for (const raw of [revoked, expired, 'invalid', Buffer.alloc(32, 1).toString('base64url')]) {
    assert.equal(await verifyUnsubscribeToken(raw), false);
    assert.deepEqual(await processUnsubscribeToken(raw), { status: 'ok' });
  }
  assert.equal(await db.suppressionEntry.count({ where: { workspaceId: f.workspace.id } }), 0);
  assert.equal(await db.emailEvent.count({ where: { workspaceId: f.workspace.id } }), 0);
});

test('concurrent provider events deduplicate and suppress in the delivery workspace', async () => {
  for (const type of ['BOUNCED', 'COMPLAINED'] as const) {
    const f = await deliveryFixture(); const other = await contactFixture();
    const event = { type, provider: 'synthetic', providerEventId: randomUUID(), providerMessageId: randomUUID() };
    await Promise.all(Array.from({ length: 8 }, () => recordProviderEvent(f.job.deliveryId, event)));
    const events = await db.emailEvent.findMany({ where: { workspaceId: f.workspace.id, providerEventId: event.providerEventId } });
    assert.equal(events.length, 1); assert.equal(events[0].emailJobId, f.job.id); assert.equal(events[0].contactId, f.contact.id);
    const suppression = await db.suppressionEntry.findUniqueOrThrow({ where: { workspaceId_normalizedEmail: { workspaceId: f.workspace.id, normalizedEmail: f.contact.normalizedEmail } } });
    assert.equal(suppression.active, true); assert.equal(suppression.reason, type === 'BOUNCED' ? 'BOUNCE' : 'COMPLAINT');
    assert.equal((await db.campaignRecipient.findUniqueOrThrow({ where: { id: f.recipient.id } })).status, type);
    assert.equal(await db.suppressionEntry.count({ where: { workspaceId: other.workspace.id } }), 0);
  }
});

test('tracking events deduplicate by delivery, type and click destination', async () => {
  const f = await deliveryFixture(); const other = await deliveryFixture();
  const target = 'https://example.invalid/path?token=synthetic';
  await Promise.all(Array.from({ length: 8 }, () => recordTrackingEvent(f.job.deliveryId, 'OPENED')));
  await Promise.all(Array.from({ length: 8 }, () => recordTrackingEvent(f.job.deliveryId, 'CLICKED', target)));
  await recordTrackingEvent(f.job.deliveryId, 'CLICKED', 'https://example.invalid/second');
  await recordTrackingEvent(other.job.deliveryId, 'OPENED');
  await recordTrackingEvent(randomUUID(), 'OPENED');
  const events = await db.emailEvent.findMany({ where: { workspaceId: f.workspace.id, emailJobId: f.job.id } });
  assert.equal(events.filter(event => event.type === 'OPENED').length, 1);
  assert.equal(events.filter(event => event.type === 'CLICKED').length, 2);
  assert.equal(JSON.stringify(events).includes(target), false);
  assert.equal(await db.emailEvent.count({ where: { workspaceId: other.workspace.id, emailJobId: other.job.id } }), 1);
});
