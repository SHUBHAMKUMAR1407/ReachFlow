import { syncGmailReplies } from '@/lib/google/replies';
import { advanceWorkflows } from './workflows';
import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requireWorkspaceMembership, requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { enqueueEmailJob } from '@/lib/database/delivery';
import { drainDatabaseJobs } from '@/lib/database/processor';
import { recordOutboxHeartbeat } from '@/lib/database/outbox';
import { getAuthMode } from '@/lib/auth/mode';

export async function getServerWorkspaceContext() {
  return requireWorkspaceMembership(process.env.OPERATOR_USER_ID || '', process.env.OPERATOR_WORKSPACE_ID || '', 'campaign:send');
}

/** Existing cron bearer authorization is checked by the route before this function. */
export async function runDatabaseAutomation(options: { useAI?: boolean } = {}) {
  if (getAuthMode() === 'users') {
    const db = getDatabase();
    // Trusted cron enumerates persisted workspaces; no client-selected tenant ID.
    const candidates = await db.$queryRaw<{ id: string }[]>`
      SELECT w."id" FROM "Workspace" w
      LEFT JOIN "IntegrationSetting" s ON s."workspaceId" = w."id" AND s."provider" = 'reachflow-system' AND s."settingKey" = 'outbox-drain'
      WHERE w."deletedAt" IS NULL AND EXISTS (SELECT 1 FROM "WorkspaceMember" m JOIN "User" u ON u."id" = m."userId" WHERE m."workspaceId" = w."id" AND m."deactivatedAt" IS NULL AND m."role" = 'OWNER' AND u."emailVerified" = true)
      ORDER BY COALESCE(s."updatedAt", '1970-01-01'::timestamptz), w."id" LIMIT 20`;
    let sent = 0, scheduled = 0, processed = 0;
    const deadline = Date.now() + 210000;
    for (const candidate of candidates) {
      if (Date.now() >= deadline) break;
      const owner = await db.workspaceMember.findFirst({ where: { workspaceId: candidate.id, deactivatedAt: null, workspace: { deletedAt: null }, role: 'OWNER', user: { emailVerified: true } } });
      if (!owner) continue;
      const context = await requireWorkspaceMembership(owner.userId, candidate.id, 'campaign:send');
      const result = await runWorkspaceAutomation(context, options);
      sent += result.sent; scheduled += result.scheduled; processed += result.processed;
    }
    return { success: true, sent, scheduled, processed };
  }
  const ctx = await getServerWorkspaceContext();
  return runWorkspaceAutomation(ctx, options);
}

async function runWorkspaceAutomation(ctx: WorkspaceContext, options: { useAI?: boolean }) {
  await requirePermission(ctx, 'campaign:send');
  const db = getDatabase();
  if (getAuthMode()==='users') await syncGmailReplies(ctx.workspaceId);
  const rules = await db.followUpRule.findMany({ where: { workspaceId: ctx.workspaceId, active: true, campaign: { workflow:false, status: 'RUNNING', archivedAt: null } }, include: { campaign: true }, orderBy: [{ campaignId: 'asc' }, { sequencePosition: 'asc' }], take: 100 });
  let scheduled = await advanceWorkflows(ctx.workspaceId);
  for (const rule of rules) {
    if (!rule.campaign.emailAccountId || rule.stepKey === 'initial') continue;
    const before = new Date(Date.now() - rule.delaySeconds * 1000);
    const recipients = await db.campaignRecipient.findMany({ where: {
      workspaceId: ctx.workspaceId, campaignId: rule.campaignId,
      status: { in: rule.stopOnReply ? ['SENT'] : ['SENT', 'REPLIED'] },
      jobs: { some: { stepKey: rule.sequencePosition && rule.sequencePosition > 1 ? `followup-${rule.sequencePosition - 1}` : 'initial', status: 'SENT', sentAt: { lte: before } }, none: { stepKey: rule.stepKey } },
    }, take: 50, orderBy: { id: 'asc' } });
    for (const recipient of recipients) {
      await enqueueEmailJob(ctx, { campaignRecipientId: recipient.id, emailAccountId: rule.campaign.emailAccountId, stepKey: rule.stepKey });
      scheduled++;
    }
  }
  const result = await drainDatabaseJobs(20, ctx.workspaceId, options);
  await recordOutboxHeartbeat(ctx.workspaceId);
  return { success: true, scheduled, ...result };
}
