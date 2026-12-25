import { emailAvailable } from '@/lib/billing/usage';
import { permitted } from '@/lib/auth/permissions';
import { checkSender } from '@/lib/database/sender';
import 'server-only';
import type { DraftTest } from './types';
import { personalize } from '@/lib/database/personalization';
import { randomUUID, createHash } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { isEmailSuppressed } from '@/lib/database/suppression';
import { requireRecentOutboxDrain } from '@/lib/database/outbox';
import { assertTrackingConfigured } from '@/lib/tracking';
import type { Prisma } from '@/generated/prisma/client';
import { ManagementError, object, text, id, ids, integer, html, designContent, variablesMissing } from './validation';
type Tx = Prisma.TransactionClient;
export async function campaignLock(tx: Tx, workspaceId: string, campaignId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Campaign" WHERE "id"=${campaignId}::uuid AND "workspaceId"=${workspaceId}::uuid FOR UPDATE`;
}
export async function audit(tx: Tx, ctx: WorkspaceContext, action: string, entityType: string, entityId?: string) {
  await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorUserId: ctx.userId, actorMemberId: ctx.memberId, action, entityType, entityId } });
}
export function snapshot(contact: { attributes: Prisma.JsonValue; email: string; firstName: string | null; lastName: string | null; company: string | null; jobTitle: string | null }) {
  return { ...object(contact.attributes), email: contact.email, firstName: contact.firstName || '',
    lastName: contact.lastName || '', company: contact.company || '', jobTitle: contact.jobTitle || '' };
}

type SavedDraft = { id: string; revision: number; recipients: number };
export function saveDraft(ctx: WorkspaceContext, input: unknown, mode: 'test'): Promise<DraftTest>;
export function saveDraft(ctx: WorkspaceContext, input: unknown, mode?: 'save'): Promise<SavedDraft>;
export async function saveDraft(ctx: WorkspaceContext, input: unknown, mode: 'test' | 'save' = 'save'): Promise<DraftTest | SavedDraft> {
  const value = object(input);
  if (value.trackingEnabled !== undefined && typeof value.trackingEnabled !== 'boolean') throw new ManagementError('Invalid tracking choice');
  const campaignId = value.id === undefined ? randomUUID() : id(value.id);
  const contactIds = ids(value.contactIds ?? []), listIds = ids(value.listIds ?? [], 10);
  const rules = value.rules ?? [];
  if (!Array.isArray(rules) || rules.length > 5) throw new ManagementError('Use at most five follow-up steps');
  const parsedRules = rules.map((entry, index) => {
    const rule = object(entry);
    if (rule.active !== undefined && typeof rule.active !== 'boolean') throw new ManagementError('Invalid follow-up state');
    return { stepKey: `followup-${index + 1}`, sequencePosition: index + 1, delaySeconds: integer(rule.delaySeconds, 60, 2592000), subject: text(rule.subject, 300), htmlBody: html(rule.htmlBody), stopOnReply: true, active: rule.active !== false };
  });
  const subject = text(value.subject ?? '', 300, false).replace(/[\r\n]/g, ' ');
  const design = designContent(value.editorBlocks ?? [], value.htmlContent ?? '', subject, mode === 'save');
  const data = { name: text(value.name), subject, htmlContent: design.html,
    emailAccountId: value.emailAccountId ? id(value.emailAccountId) : null, trackingEnabled: value.trackingEnabled !== false,
    editorBlocks: design.blocks, emailTemplateId: value.emailTemplateId ? id(value.emailTemplateId) : null };
  return getDatabase().$transaction(async tx => {
    const liveRole = await requirePermission(ctx, 'campaign:write', tx);
    const editor = !permitted(liveRole,'campaign:send');
    if (mode !== 'save' || contactIds.length || listIds.length || data.emailAccountId || parsedRules.length) {
      await requirePermission(ctx, 'campaign:send', tx);
    }
    await campaignLock(tx, ctx.workspaceId, campaignId);
    const prior = await tx.campaign.findFirst({ where: { workspaceId: ctx.workspaceId, id: campaignId } });
    if (value.id && (!prior || prior.workflow || prior.status !== 'DRAFT' || prior.archivedAt || prior.revision !== integer(value.revision))) throw new ManagementError('Draft changed or is no longer editable. Reload before saving.');
    if (prior && await tx.emailJob.count({ where: { workspaceId: ctx.workspaceId, campaignRecipient: { campaignId } } })) throw new ManagementError('A campaign with delivery jobs cannot be edited');
    if (data.emailAccountId && !await tx.emailAccount.findFirst({ where: { id: data.emailAccountId, workspaceId: ctx.workspaceId, active: true }, select: { id: true } })) throw new ManagementError('Select an active workspace sender');
    if (data.emailTemplateId && !await tx.emailTemplate.findFirst({ where: { id: data.emailTemplateId, workspaceId: ctx.workspaceId, archivedAt: null } })) throw new ManagementError('Template unavailable');
    if (await tx.contactList.count({ where: { workspaceId: ctx.workspaceId, id: { in: listIds } } }) !== listIds.length) throw new ManagementError('List unavailable');
    if (await tx.contact.count({ where: { workspaceId: ctx.workspaceId, id: { in: contactIds }, archivedAt: null } }) !== contactIds.length) throw new ManagementError('Contact unavailable or archived');
    const contacts = await tx.contact.findMany({ where: { workspaceId: ctx.workspaceId, archivedAt: null, OR: [{ id: { in: contactIds } }, { listMemberships: { some: { workspaceId: ctx.workspaceId, contactListId: { in: listIds } } } }] }, orderBy: { normalizedEmail: 'asc' }, take: 1001 });
    if (contacts.length > 1000) throw new ManagementError('Campaigns are limited to 1000 contacts');
    const blocked = await tx.suppressionEntry.findMany({
      where: { workspaceId: ctx.workspaceId, active: true, normalizedEmail: { in: contacts.map(c => c.normalizedEmail) } },
      select: { normalizedEmail: true },
    });
    const excluded = new Set(blocked.map(entry => entry.normalizedEmail));
    if (mode === 'test') {
      const eligible = contacts.filter(contact => !excluded.has(contact.normalizedEmail));
      const messages = [{ subject: data.subject, htmlBody: data.htmlContent }, ...parsedRules.filter(rule => rule.active)];
      const content = messages.map(message => message.subject + message.htmlBody).join('');
      const missing = new Set<string>();
      let incomplete = 0;
      for (const contact of eligible) {
        const keys = variablesMissing(content, snapshot(contact));
        if (keys.length) incomplete++;
        for (const key of keys) missing.add(key);
      }
      const sample = eligible[0];
      const fields = sample && snapshot(sample);
      return {
        eligible: eligible.length, suppressed: contacts.length - eligible.length, incomplete,
        missing: [...missing].slice(0, 10), email: sample?.email,
        previews: fields ? messages.map(message => ({
          subject: personalize(message.subject, fields, false),
          html: personalize(message.htmlBody, fields, true),
        })) : [],
      };
    }
    const contentHash = createHash('sha256').update(JSON.stringify({data,contactIds:contacts.map(c=>c.id),rules:parsedRules})).digest('hex');
    const campaign = prior ? await tx.campaign.update({ where: { id: campaignId }, data: { ...data, contentHash, managed: true, revision: { increment: 1 } } }) : await tx.campaign.create({ data: { ...data, id: campaignId, workspaceId: ctx.workspaceId, requestKey: randomUUID(), contentHash, managed: true } });
    if (editor) {
      if (prior) await tx.campaign.update({ where: { id: campaignId }, data: { emailAccountId: prior.emailAccountId, trackingEnabled: prior.trackingEnabled } });
      await audit(tx, ctx, 'campaign.content-saved', 'Campaign', campaignId);
      return { id: campaign.id, revision: campaign.revision, recipients: await tx.campaignRecipient.count({ where: { workspaceId: ctx.workspaceId, campaignId } }) };
    }
    await tx.campaignRecipient.deleteMany({ where: { workspaceId: ctx.workspaceId, campaignId } });
    if (contacts.length) {
      await tx.campaignRecipient.createMany({ data: contacts.map(contact => ({
        workspaceId: ctx.workspaceId, campaignId, contactId: contact.id, normalizedEmail: contact.normalizedEmail,
        personalization: snapshot(contact),
        status: excluded.has(contact.normalizedEmail) ? 'SUPPRESSED' : 'PENDING',
      })) });
    }
    await tx.followUpRule.deleteMany({ where: { workspaceId: ctx.workspaceId, campaignId } });
    for (const rule of parsedRules) await tx.followUpRule.create({ data: { ...rule, workspaceId: ctx.workspaceId, campaignId } });
    await audit(tx, ctx, 'campaign.draft-saved', 'Campaign', campaignId);
    return { id: campaign.id, revision: campaign.revision, recipients: contacts.length };
  }, { timeout: 30000 });
}
export async function transitionCampaign(ctx: WorkspaceContext, input: unknown) {
  const value = object(input), campaignId = id(value.id), action = text(value.action, 30);
  if (['launch','schedule'].includes(action)) { await requireRecentOutboxDrain(ctx); assertTrackingConfigured(); }
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx, 'campaign:send', tx);
    await campaignLock(tx, ctx.workspaceId, campaignId);
    const campaign = await tx.campaign.findFirst({ where: { id: campaignId, workspaceId: ctx.workspaceId }, include: { followUpRules: true } });
    if (!campaign || campaign.workflow || campaign.archivedAt || campaign.revision !== integer(value.revision)) throw new ManagementError('Campaign changed or is unavailable. Reload first.');
    const now = new Date();
    if (['launch','schedule'].includes(action)) {
      if (!await emailAvailable(tx,ctx.workspaceId,now)) throw new ManagementError('Monthly email allowance reached');
      if (campaign.status !== 'DRAFT' || !campaign.managed || value.confirm !== (action === 'launch' ? 'SEND' : 'SCHEDULE')) throw new ManagementError('Explicit launch confirmation is required');
      const scheduledAt = action === 'schedule' ? new Date(text(value.scheduledAt, 40)) : now;
      if (!Number.isFinite(scheduledAt.getTime()) || (action === 'schedule' && (scheduledAt <= now || scheduledAt.getTime() > now.getTime() + 366 * 86400000))) throw new ManagementError('Choose a future UTC date within one year');
      if (!campaign.emailAccountId) throw new ManagementError('Select a sender');
      const account = await checkSender(tx, ctx, campaign.emailAccountId);
      designContent(campaign.editorBlocks, campaign.htmlContent, campaign.subject);
      if (!campaign.subject || !campaign.htmlContent) throw new ManagementError('Sender, subject and email content are required');
      const recipients = await tx.campaignRecipient.findMany({ where: { workspaceId: ctx.workspaceId, campaignId }, include: { contact: { select: { archivedAt: true } } }, take: 1001 });
      if (!recipients.length || recipients.length > 1000) throw new ManagementError('Select between 1 and 1000 contacts');
      let queued = 0;
      for (const recipient of recipients) {
        if (recipient.contact.archivedAt || await isEmailSuppressed(tx, ctx.workspaceId, recipient.normalizedEmail)) {
          await tx.campaignRecipient.update({ where: { id: recipient.id }, data: { status: 'SUPPRESSED' } }); continue;
        }
        const missing = variablesMissing(campaign.subject + campaign.htmlContent + campaign.followUpRules.filter(r => r.active).map(r => (r.subject || '') + (r.htmlBody || '')).join(''), object(recipient.personalization));
        if (missing.length) throw new ManagementError(`Personalisation fields missing: ${missing.slice(0, 6).join(', ')}`);
        // Launch confirmation is the existing operator attestation for this audience.
        await tx.campaignRecipient.update({where:{id:recipient.id},data:{consentAt:now}});
        await tx.emailJob.create({ data: { workspaceId: ctx.workspaceId, campaignRecipientId: recipient.id, emailAccountId: account.id, availableAt: scheduledAt } }); queued++;
      }
      if (!queued) throw new ManagementError('All selected recipients are suppressed or archived');
      await tx.campaign.update({ where: { id: campaignId }, data: { approvedFrom:account.fromEmail, status: action === 'schedule' ? 'SCHEDULED' : 'RUNNING', scheduledAt, startedAt: action === 'launch' ? now : null,
        contentHash: createHash('sha256').update(campaign.subject + campaign.htmlContent).digest('hex'), revision: { increment: 1 } } });
    } else {
      if (value.confirm !== true) throw new ManagementError('Confirm this campaign operation');
      const allowed: Record<string, string[]> = { pause: ['RUNNING','SCHEDULED'], resume: ['PAUSED'], cancel: ['DRAFT','RUNNING','SCHEDULED','PAUSED'], archive: ['DRAFT','COMPLETED','CANCELLED','FAILED'] };
      if (!Object.hasOwn(allowed, action) || !allowed[action].includes(campaign.status)) throw new ManagementError('This transition is not allowed');
      if(action==='resume') {
        const sender=await checkSender(tx,ctx,id(campaign.emailAccountId));
        if(campaign.approvedFrom && campaign.approvedFrom!==sender.fromEmail)
          throw new ManagementError('Sender identity changed. Duplicate the campaign and review the new From address before sending.');
      }
      if (action === 'cancel') {
        const pending = { workspaceId: ctx.workspaceId, campaignRecipient: { workspaceId: ctx.workspaceId, campaignId } };
        await tx.deliveryAttempt.updateMany({ where: { workspaceId: ctx.workspaceId, status: 'CLAIMED', emailJob: pending }, data: { status: 'FAILED', completedAt: now, errorCode: 'CAMPAIGN_CANCELLED' } });
        await tx.emailJob.updateMany({ where: { ...pending, status: { in: ['PENDING','RETRY','CLAIMED'] } }, data: { status: 'FAILED', lastErrorCode: 'CAMPAIGN_CANCELLED', leaseToken: null, leaseExpiresAt: null } });
      }
      await tx.campaign.update({ where: { id: campaignId }, data: { ...(action === 'archive' ? { archivedAt: now } : { status: action === 'pause' ? 'PAUSED' : action === 'cancel' ? 'CANCELLED' : campaign.scheduledAt && campaign.scheduledAt > now ? 'SCHEDULED' : 'RUNNING' }), revision: { increment: 1 } } });
    }
    await audit(tx, ctx, `campaign.${action}`, 'Campaign', campaignId);
    return { id: campaignId };
  }, { timeout: 30000 });
}
export async function duplicateCampaign(ctx: WorkspaceContext, campaignId: string) {
  await requirePermission(ctx, 'campaign:send');
  const db = getDatabase(), campaign = await db.campaign.findFirst({ where: { id: id(campaignId), workspaceId: ctx.workspaceId }, include: { recipients: { select: { contactId: true } }, followUpRules: true } });
  if (!campaign || campaign.workflow) throw new ManagementError('Campaign unavailable');
  const active = await db.contact.findMany({ where: { workspaceId: ctx.workspaceId, id: { in: campaign.recipients.map(r => r.contactId) }, archivedAt: null }, select: { id: true } });
  return saveDraft(ctx, { name: `${campaign.name.slice(0, 180)} (copy)`, subject: campaign.subject, htmlContent: campaign.htmlContent, emailAccountId: campaign.emailAccountId,
    contactIds: active.map(c => c.id), editorBlocks: campaign.editorBlocks, trackingEnabled: campaign.trackingEnabled, rules: campaign.followUpRules.map(r => ({ ...r, subject: r.subject || campaign.subject, htmlBody: r.htmlBody || campaign.htmlContent })) });
}
