import { contactBudget, checkBudget } from '@/lib/billing/usage';
import { checkSender } from './sender';
import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { encryptCredentials } from '@/lib/database/credentials';
import { isEmailSuppressed, normalizeEmail } from '@/lib/database/suppression';
import { isSuppressed } from '@/lib/input-validation';

export interface DatabaseCampaignInput {
  subject: string;
  htmlContent: string;
  recipients: Record<string, string>[];
  provider: 'smtp' | 'ses' | 'gmail';
  fromEmail: string;
  fromName?: string;
  emailAccountId?:string;
  smtpConfig?: { host: string; port: number; user: string; pass: string };
}
export class IdempotencyConflictError extends Error {}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

/** Persist the campaign and initial jobs together; SQS is only a wake-up mechanism. */
export async function createDatabaseCampaign(ctx: WorkspaceContext, input: DatabaseCampaignInput, requestKey: string) {
  if (!requestKey || requestKey.length > 200 || /[\x00-\x1f]/.test(requestKey)) throw new Error('Invalid idempotency key');
  const recipients = [...new Map(input.recipients.map(row => [normalizeEmail(row.email), row])).entries()].sort(([a], [b]) => a.localeCompare(b));
  const contentHash = createHash('sha256').update(JSON.stringify({
    subject: input.subject, htmlContent: input.htmlContent, provider: input.provider, fromEmail: input.fromEmail, emailAccountId:input.emailAccountId,
    recipients: recipients.map(([email, fields]) => [email, Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)))]),
  })).digest('hex');
  const database = getDatabase();
  async function existing() {
    await requirePermission(ctx, 'campaign:send', database);
    const campaign = await database.campaign.findUnique({ where: { workspaceId_requestKey: { workspaceId: ctx.workspaceId, requestKey } } });
    if (!campaign) return null;
    if (campaign.contentHash !== contentHash) throw new IdempotencyConflictError('Idempotency key already belongs to different content');
    const jobs = await database.emailJob.findMany({ where: { workspaceId: ctx.workspaceId, campaignRecipient: { campaignId: campaign.id, workspaceId: ctx.workspaceId }, stepKey: 'initial' }, select: { id: true } });
    return { campaignId: campaign.id, jobIds: jobs.map(job => job.id), recipientCount: jobs.length, duplicate: true };
  }
  const prior = await existing();
  if (prior) return prior;
  try {
    return await database.$transaction(async tx => {
      await requirePermission(ctx, 'campaign:send', tx);
      const accountId = input.emailAccountId??randomUUID();
      if(input.emailAccountId) {
        const sender=await checkSender(tx,ctx,accountId);
        if(sender.provider.toLowerCase()!==input.provider || sender.fromEmail!==normalizeEmail(input.fromEmail))throw new Error('Sender mismatch');
      } else {
      await requirePermission(ctx, 'account:manage', tx);
      if (input.provider === 'gmail') throw new Error('Connect a Google mailbox before sending');
      const credentials = input.provider === 'smtp'
        ? { smtp: input.smtpConfig }
        : { ses: { region: process.env.AWS_SES_REGION, configurationSetName: process.env.AWS_SES_CONFIGURATION_SET } };
      if (input.provider === 'smtp' && !input.smtpConfig?.pass) throw new Error('SMTP credentials required');
      await tx.emailAccount.create({ data: {
        id: accountId, workspaceId: ctx.workspaceId, name: 'Campaign sender', provider: input.provider === 'smtp' ? 'SMTP' : 'SES',
        fromEmail: normalizeEmail(input.fromEmail), fromName: input.fromName, active: true,
        encryptedCredentials: encryptCredentials(credentials, ctx.workspaceId, accountId),
      } });
      }
      const campaign = await tx.campaign.create({ data: {
        approvedFrom: normalizeEmail(input.fromEmail),
        workspaceId: ctx.workspaceId, name: input.subject, subject: input.subject, htmlContent: input.htmlContent,
        emailAccountId: accountId, requestKey, contentHash, status: 'RUNNING', startedAt: new Date(),
      } });
      const jobIds: string[] = [];
      let remaining = await contactBudget(tx, ctx.workspaceId);
      for (const [email, row] of recipients) {
        if (isSuppressed(row) || await isEmailSuppressed(tx, ctx.workspaceId, email)) continue;
        if (!await tx.contact.findUnique({where:{workspaceId_normalizedEmail:{workspaceId:ctx.workspaceId,normalizedEmail:email}},select:{id:true}})) checkBudget(remaining--);
        const contact = await tx.contact.upsert({ where: { workspaceId_normalizedEmail: { workspaceId: ctx.workspaceId, normalizedEmail: email } },
          create: { workspaceId: ctx.workspaceId, email, normalizedEmail: email, firstName: row.firstName, attributes: row }, update: {} });
        const recipient = await tx.campaignRecipient.create({ data: {
          workspaceId: ctx.workspaceId, campaignId: campaign.id, contactId: contact.id, normalizedEmail: email, consentAt:new Date(), personalization: row,
        } });
        const job = await tx.emailJob.create({ data: { workspaceId: ctx.workspaceId, campaignRecipientId: recipient.id, emailAccountId: accountId } });
        jobIds.push(job.id);
      }
      await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorMemberId: ctx.memberId, action: 'campaign.created', entityType: 'Campaign', entityId: campaign.id, metadata: { jobCount: jobIds.length } } });
      return { campaignId: campaign.id, jobIds, recipientCount: jobIds.length, duplicate: false };
    }, { timeout: 30000 });
  } catch (error: unknown) {
    if (errorCode(error) === 'P2002') {
      const concurrent = await existing();
      if (concurrent) return concurrent;
    }
    throw error;
  }
}
