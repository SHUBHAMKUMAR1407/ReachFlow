import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { getDatabase } from './client';
import { lockEmail, suppressEmail } from './suppression';
import { isUuid } from './authorization';

export type ProviderEventType = 'SENT' | 'DELIVERED' | 'BOUNCED' | 'COMPLAINED' | 'REPLIED';
export interface ProviderEventInput {
  type: ProviderEventType;
  provider: string;
  providerEventId: string;
  providerMessageId?: string;
}

function digest(parts: unknown[]): string { return createHash('sha256').update(JSON.stringify(parts)).digest('hex'); }

/** deliveryId must come from verified tracking claims; workspace is resolved here. */
export async function recordTrackingEvent(deliveryId: string, type: 'OPENED' | 'CLICKED', target?: string): Promise<void> {
  if (!isUuid(deliveryId)) return;
  if (!['OPENED', 'CLICKED'].includes(type)) throw new Error('Invalid tracking event');
  // Store only a hash of click destinations: URLs may contain personal data or tokens.
  const dedupKey = `tracking:${digest([deliveryId, type, type === 'CLICKED' ? target || '' : ''])}`;
  await getDatabase().$transaction(async tx => {
    const job = await tx.emailJob.findUnique({ where: { deliveryId } });
    if (!job) return;
    await tx.emailEvent.createMany({ data: [{ workspaceId: job.workspaceId, emailJobId: job.id, campaignRecipientId: job.campaignRecipientId, type, dedupKey }], skipDuplicates: true });
  });
}

/** Only invoke after provider signature verification. Never accept client workspace IDs. */
export async function recordProviderEvent(deliveryId: string, event: ProviderEventInput, metadata?: Prisma.InputJsonValue): Promise<void> {
  if (!isUuid(deliveryId)) return;
  // Arbitrary provider metadata can contain recipient addresses and credentials.
  void metadata;
  if (!['SENT', 'DELIVERED', 'BOUNCED', 'COMPLAINED', 'REPLIED'].includes(event.type) || !event.provider?.trim() || !event.providerEventId?.trim()) throw new Error('Invalid provider event');
  const dedupKey = `provider:${digest([event.provider, event.providerEventId])}`;
  await getDatabase().$transaction(async tx => {
    const job = await tx.emailJob.findUnique({ where: { deliveryId }, include: { campaignRecipient: { include: { contact: true } } } });
    if (!job) return;
    const contact = job.campaignRecipient.contact;
    await lockEmail(tx, job.workspaceId, contact.normalizedEmail);
    const existing = await tx.emailEvent.findUnique({ where: { workspaceId_dedupKey: { workspaceId: job.workspaceId, dedupKey } }, select: { id: true } });
    if (existing) return;
    await tx.emailEvent.create({ data: { workspaceId: job.workspaceId, contactId: contact.id, emailJobId: job.id, campaignRecipientId: job.campaignRecipientId, type: event.type, provider: event.provider, providerEventId: event.providerEventId, providerMessageId: event.providerMessageId, dedupKey } });
    if (event.type === 'BOUNCED' || event.type === 'COMPLAINED') {
      await suppressEmail(tx, job.workspaceId, contact.normalizedEmail, event.type === 'BOUNCED' ? 'BOUNCE' : 'COMPLAINT', event.provider);
      await tx.campaignRecipient.update({ where: { workspaceId_id: { workspaceId: job.workspaceId, id: job.campaignRecipientId } }, data: { status: event.type } });
    }
    if (event.type === 'REPLIED') await tx.campaignRecipient.update({ where: { workspaceId_id: { workspaceId: job.workspaceId, id: job.campaignRecipientId } }, data: { status: 'REPLIED', repliedAt: new Date() } });
  });
}
