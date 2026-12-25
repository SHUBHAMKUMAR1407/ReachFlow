import 'server-only';
import { stopPendingSteps } from './stop-workflow';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { getDatabase } from './client';

export type DatabaseTransaction = Prisma.TransactionClient;
export type SuppressionReason = 'UNSUBSCRIBE' | 'BOUNCE' | 'COMPLAINT' | 'MANUAL';

export function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(normalized)) throw new Error('Invalid email');
  return normalized;
}

/** Shared with beginSend: hold this transaction lock through the suppression check. */
export async function lockEmail(tx: DatabaseTransaction, workspaceId: string, normalizedEmail: string): Promise<void> {
  const scope = JSON.stringify([workspaceId, normalizeEmail(normalizedEmail)]);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))::text`;
}

export async function isEmailSuppressed(tx: DatabaseTransaction, workspaceId: string, email: string): Promise<boolean> {
  const row = await tx.suppressionEntry.findUnique({ where: { workspaceId_normalizedEmail: { workspaceId, normalizedEmail: normalizeEmail(email) } }, select: { active: true } });
  return row?.active === true;
}

export async function suppressEmail(tx: DatabaseTransaction, workspaceId: string, email: string, reason: SuppressionReason, source?: string): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  await lockEmail(tx, workspaceId, normalizedEmail);
  // Withdrawal is permanent for this enrolment, even if a suppression is later lifted.
  const stopped=await tx.campaignRecipient.updateMany({
    where:{workspaceId,normalizedEmail,consentAt:{not:null},outcome:null},
    data:{withdrawnAt:new Date(),outcome:reason,nextAt:null},
  });
  if (stopped.count) await stopPendingSteps(tx,workspaceId,{normalizedEmail,campaign:{workflow:true},withdrawnAt:{not:null}},new Date());
  await tx.suppressionEntry.upsert({
    where: { workspaceId_normalizedEmail: { workspaceId, normalizedEmail } },
    create: { workspaceId, normalizedEmail, reason, source, active: true },
    update: { active: true, reason, source, revokedAt: null },
  });
}

function tokenHash(raw: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const bytes = Buffer.from(raw, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== raw) return null;
  return createHash('sha256').update(raw).digest('hex');
}

/** Internal trusted scope only. Raw bearer value is returned once and never persisted. */
export async function issueUnsubscribeToken(workspaceId: string, contactId: string, tx?: DatabaseTransaction, emailJobId?:string): Promise<string> {
  const db = tx ?? getDatabase();
  const contact = await db.contact.findUnique({ where: { workspaceId_id: { workspaceId, id: contactId } }, select: { id: true } });
  if (!contact) throw new Error('Contact unavailable');
  if (emailJobId && !await db.emailJob.findFirst({where:{workspaceId,id:emailJobId,campaignRecipient:{workspaceId,contactId}},select:{id:true}})) {
    throw new Error('Message unavailable');
  }
  const raw = randomBytes(32).toString('base64url');
  await db.unsubscribeToken.create({ data: { workspaceId, contactId, emailJobId, tokenHash: tokenHash(raw)! } });
  return raw;
}

/** Read-only; callers must never expose validity or identity in public GET responses. */
export async function verifyUnsubscribeToken(raw: string): Promise<boolean> {
  const hash = tokenHash(raw);
  if (!hash) return false;
  const row = await getDatabase().unsubscribeToken.findUnique({ where: { tokenHash: hash }, select: { revokedAt: true, expiresAt: true } });
  return !!row && !row.revokedAt && (!row.expiresAt || row.expiresAt > new Date());
}

export async function processUnsubscribeToken(raw: string): Promise<{ status: 'ok' }> {
  const hash = tokenHash(raw);
  if (!hash) return { status: 'ok' };
  await getDatabase().$transaction(async tx => {
    const token = await tx.unsubscribeToken.findUnique({ where: { tokenHash: hash }, include: { contact: true, emailJob: {select:{id:true,campaignRecipientId:true}} } });
    if (!token || token.revokedAt || (token.expiresAt && token.expiresAt <= new Date())) return;
    await lockEmail(tx, token.workspaceId, token.contact.normalizedEmail);
    // Re-read after the lock: simultaneous POSTs must not duplicate history.
    const current = await tx.unsubscribeToken.findUnique({ where: { tokenHash: hash } });
    if (!current || current.usedAt || current.revokedAt || (current.expiresAt && current.expiresAt <= new Date())) return;
    await suppressEmail(tx, token.workspaceId, token.contact.normalizedEmail, 'UNSUBSCRIBE', 'unsubscribe');
    const dedupKey = `unsubscribe:${token.id}`;
    await tx.emailEvent.upsert({ where: { workspaceId_dedupKey: { workspaceId: token.workspaceId, dedupKey } }, create: { workspaceId: token.workspaceId, contactId: token.contactId, emailJobId:token.emailJob?.id, campaignRecipientId:token.emailJob?.campaignRecipientId, type: 'UNSUBSCRIBED', dedupKey }, update: {} });
    await tx.auditLog.create({ data: { workspaceId: token.workspaceId, action: 'contact.unsubscribed', entityType: 'Contact', entityId: token.contactId, metadata: { source: 'unsubscribe-token' } } });
    await tx.campaignRecipient.updateMany({ where: { workspaceId: token.workspaceId, contactId: token.contactId, status: { notIn: ['BOUNCED', 'COMPLAINED'] } }, data: { status: 'UNSUBSCRIBED' } });
    await tx.unsubscribeToken.update({ where: { id: token.id }, data: { usedAt: new Date(), lastUsedAt: new Date(), useCount: { increment: 1 } } });
  });
  return { status: 'ok' };
}

export function createUnsubscribeUrl(raw: string): string {
  if (!tokenHash(raw)) throw new Error('Invalid unsubscribe token');
  const base = new URL(process.env.NEXT_PUBLIC_BASE_URL || '');
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) throw new Error('Invalid application origin');
  const url = new URL('/api/trk/unsubscribe', base);
  url.searchParams.set('token', raw);
  return url.toString();
}
