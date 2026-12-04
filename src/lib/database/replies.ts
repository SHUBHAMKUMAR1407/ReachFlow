import 'server-only';
import { createHash } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import { getServerWorkspaceContext } from '@/lib/database/automation';
import { recordProviderEvent } from '@/lib/database/events';

export async function getDatabaseReplyCampaigns() {
  const ctx = await getServerWorkspaceContext();
  const campaigns = await getDatabase().campaign.findMany({ where: { workspaceId: ctx.workspaceId, status: { in: ['RUNNING', 'COMPLETED'] } }, take: 50, orderBy: { createdAt: 'desc' }, select: { id: true } });
  return campaigns.map(campaign => ({ spreadsheetId: campaign.id, sheetName: 'Sheet1' }));
}

export async function getDatabaseReplyRecipients(campaignId: string) {
  const ctx = await getServerWorkspaceContext();
  const recipients = await getDatabase().campaignRecipient.findMany({ where: { workspaceId: ctx.workspaceId, campaignId }, include: {
    jobs: { where: { status: 'SENT' }, orderBy: { sentAt: 'desc' }, take: 1 }, contact: true,
  }, take: 1000 });
  return {
    headers: ['email', 'emailId', 'deliveredAt'], sheetNameUsed: 'Sheet1',
    recipients: recipients.filter(recipient => recipient.jobs.length > 0).map(recipient => ({
      email: recipient.normalizedEmail, emailId: recipient.jobs[0].deliveryId, deliveredAt: recipient.jobs[0].sentAt?.toISOString() || '',
    })),
  };
}

export async function recordDatabaseReply(deliveryId: string, messageId: string | undefined, content: string | undefined): Promise<void> {
  const ctx = await getServerWorkspaceContext();
  const job = await getDatabase().emailJob.findFirst({ where: { deliveryId, workspaceId: ctx.workspaceId }, select: { id: true } });
  if (!job) return;
  const providerEventId = messageId || createHash('sha256').update(JSON.stringify([deliveryId, content || ''])).digest('hex');
  await recordProviderEvent(deliveryId, { type: 'REPLIED', provider: 'imap', providerEventId });
}
