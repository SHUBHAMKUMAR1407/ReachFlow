import { approvedFixture } from './fixtures';
﻿import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { getDatabase } from '../../src/lib/database/client';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { createDatabaseCampaign } from '../../src/lib/database/campaigns';
import { claimEmailJob, beginEmailSend } from '../../src/lib/database/delivery';
import { lockEmail } from '../../src/lib/database/suppression';
import { requireRecentOutboxDrain, recordOutboxHeartbeat } from '../../src/lib/database/outbox';

const db = createTestDatabase();
after(async () => { await db.$disconnect(); await getDatabase().$disconnect(); });

test('reply committed while admission waits on the email lock stops a follow-up', async () => {
  const { workspace, user } = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(user.id, workspace.id, 'campaign:send', db);
  const campaign = await createDatabaseCampaign(ctx, { subject: 'Test', htmlContent: '<p>Test</p>', provider: 'smtp', fromEmail: 'sender@example.invalid',
    smtpConfig: { host: 'smtp.example.invalid', user: 'sender@example.invalid', pass: 'fixture', port: 587 }, recipients: [{ email: 'reply-race@example.invalid' }] }, randomUUID());
  const sender=await db.campaign.findUniqueOrThrow({where:{id:campaign.campaignId}});
  await approvedFixture(db,workspace.id,sender.emailAccountId!);
  const job = await db.emailJob.findUniqueOrThrow({ where: { id: campaign.jobIds[0] } });
  await db.followUpRule.create({ data: { workspaceId: workspace.id, campaignId: campaign.campaignId, stepKey: 'follow-up', delaySeconds: 0, stopOnReply: true } });
  await db.emailJob.update({ where: { id: job.id }, data: { stepKey: 'follow-up' } });
  await db.campaignRecipient.update({ where: { id: job.campaignRecipientId }, data: { status: 'SENT' } });
  const claim = await claimEmailJob(job.id);
  assert.ok(claim?.leaseToken);
  let pending: ReturnType<typeof beginEmailSend> | undefined;
  await db.$transaction(async tx => {
    await lockEmail(tx, workspace.id, 'reply-race@example.invalid');
    const [owner] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    pending = beginEmailSend(job.id, claim.leaseToken!);
    let blocked = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      const [row] = await db.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (
        SELECT 1 FROM pg_locks waiting JOIN pg_locks held USING (locktype, database, classid, objid, objsubid)
        WHERE held.pid = ${owner.pid} AND held.granted AND NOT waiting.granted
      ) AS blocked`;
      if (row.blocked) { blocked = true; break; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(blocked, true, 'Admission must be waiting on the held real PostgreSQL lock');
    await tx.campaignRecipient.update({ where: { id: job.campaignRecipientId }, data: { status: 'REPLIED', repliedAt: new Date() } });
  }, { timeout: 15000 });
  const result = await pending;
  assert.equal(result?.status, 'SUPPRESSED');
});

test('campaign admission requires a recent tenant-specific observed drain heartbeat', async () => {
  const a = await createWorkspaceFixture(db), b = await createWorkspaceFixture(db);
  const contextA = await requireWorkspaceMembership(a.user.id, a.workspace.id, 'campaign:send', db);
  const contextB = await requireWorkspaceMembership(b.user.id, b.workspace.id, 'campaign:send', db);
  await assert.rejects(requireRecentOutboxDrain(contextA), /recent authenticated/);
  await recordOutboxHeartbeat(a.workspace.id);
  await requireRecentOutboxDrain(contextA);
  await assert.rejects(requireRecentOutboxDrain(contextB), /recent authenticated/);
  await db.integrationSetting.updateMany({ where: { workspaceId: a.workspace.id, provider: 'reachflow-system', settingKey: 'outbox-drain' }, data: { metadata: { lastRunAt: new Date(0).toISOString() } } });
  await assert.rejects(requireRecentOutboxDrain(contextA), /recent authenticated/);
});
