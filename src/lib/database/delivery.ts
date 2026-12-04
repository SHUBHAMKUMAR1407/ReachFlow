import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client';
import { getDatabase } from './client';
import { requirePermission, type WorkspaceContext } from './authorization';
import { isEmailSuppressed, lockEmail } from './suppression';

type Tx = Prisma.TransactionClient;
export interface EnqueueEmailJobInput {
  campaignRecipientId: string;
  emailAccountId: string;
  stepKey?: string;
  maxAttempts?: number;
  availableAt?: Date;
}
export interface ClaimEmailJobOptions { leaseMs?: number }
export interface FailEmailJobOptions {
  /** Store a redacted, stable code, never a provider response or credentials. */
  errorCode: string;
  retryable?: boolean;
  /** True only when the provider definitively did not accept the message. */
  definitiveNonDelivery?: boolean;
}

function positiveInteger(value: number, maximum: number, name: string) {
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

async function databaseNow(tx: Tx) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  return row.now;
}

export async function enqueueEmailJob(ctx: WorkspaceContext, input: EnqueueEmailJobInput) {
  const stepKey = (input.stepKey ?? 'initial').trim();
  if (!stepKey || stepKey.length > 200) throw new Error('Invalid stepKey');
  const maxAttempts = positiveInteger(input.maxAttempts ?? 3, 10, 'maxAttempts');
  if (input.availableAt && !Number.isFinite(input.availableAt.getTime())) throw new Error('Invalid availableAt');
  return getDatabase().$transaction(async (tx) => {
    await requirePermission(ctx, 'campaign:send', tx);
    const recipient = await tx.campaignRecipient.findFirst({
      where: { id: input.campaignRecipientId, workspaceId: ctx.workspaceId },
      include: { campaign: true },
    });
    const account = await tx.emailAccount.findFirst({
      where: { id: input.emailAccountId, workspaceId: ctx.workspaceId, active: true },
    });
    if (!recipient || !account || recipient.campaign.emailAccountId !== account.id) {
      throw new Error('Invalid delivery recipient or account');
    }
    // Nonempty no-op update permits native ON CONFLICT while preserving identity.
    return tx.emailJob.upsert({
      where: { workspaceId_campaignRecipientId_stepKey: {
        workspaceId: ctx.workspaceId, campaignRecipientId: recipient.id, stepKey,
      } },
      create: { workspaceId: ctx.workspaceId, campaignRecipientId: recipient.id,
        emailAccountId: account.id, stepKey, maxAttempts, availableAt: input.availableAt },
      update: { stepKey },
    });
  });
}

/** Trusted worker boundary: the authenticated processor supplies a job ID only. */
export async function claimEmailJob(jobId: string, options: ClaimEmailJobOptions = {}) {
  const leaseMs = positiveInteger(options.leaseMs ?? 60_000, 900_000, 'leaseMs');
  return getDatabase().$transaction(async (tx) => {
    const job = await tx.emailJob.findUnique({ where: { id: jobId } });
    if (!job || job.attemptCount >= job.maxAttempts) return null;
    const now = await databaseNow(tx);
    const leaseToken = randomUUID();
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);
    const [claimed] = await tx.emailJob.updateManyAndReturn({
      where: { id: job.id, workspaceId: job.workspaceId, status: { in: ['PENDING', 'RETRY'] },
        availableAt: { lte: now }, attemptCount: job.attemptCount },
      data: { status: 'CLAIMED', attemptCount: { increment: 1 }, leaseToken, leaseExpiresAt },
    });
    if (!claimed) return null;
    await tx.deliveryAttempt.create({ data: { workspaceId: claimed.workspaceId,
      emailJobId: claimed.id, attemptNumber: claimed.attemptCount, leaseToken,
      status: 'CLAIMED', startedAt: now, leaseExpiresAt } });
    return claimed;
  });
}

export const claimJobById = claimEmailJob;

/** Commit SENDING before calling a provider; this transaction makes no network calls. */
export async function beginEmailSend(jobId: string, leaseToken: string) {
  return getDatabase().$transaction(async (tx) => {
    const job = await tx.emailJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'CLAIMED' || job.leaseToken !== leaseToken) return null;
    const snapshot = await tx.campaignRecipient.findUniqueOrThrow({ where: { workspaceId_id: { workspaceId: job.workspaceId, id: job.campaignRecipientId } }, select: { normalizedEmail: true } });
    const email = snapshot.normalizedEmail;
    await lockEmail(tx, job.workspaceId, email);
    const now = await databaseNow(tx);
    const suppressed = await isEmailSuppressed(tx, job.workspaceId, email);
    // Reply processing shares this lock; pre-lock snapshots cannot authorize a send.
    const recipient = await tx.campaignRecipient.findUniqueOrThrow({ where: { workspaceId_id: { workspaceId: job.workspaceId, id: job.campaignRecipientId } } });
    const campaign = await tx.campaign.findUniqueOrThrow({ where: { workspaceId_id: { workspaceId: job.workspaceId, id: recipient.campaignId } } });
    const account = await tx.emailAccount.findUniqueOrThrow({ where: { workspaceId_id: { workspaceId: job.workspaceId, id: job.emailAccountId } } });
    const rule = job.stepKey === 'initial' ? null : await tx.followUpRule.findUnique({ where: {
      workspaceId_campaignId_stepKey: { workspaceId: job.workspaceId, campaignId: recipient.campaignId, stepKey: job.stepKey },
    } });
    const stopped = ['BOUNCED', 'COMPLAINED', 'UNSUBSCRIBED', 'SUPPRESSED'].includes(recipient.status)
      || (recipient.status === 'REPLIED' && rule?.stopOnReply !== false);
    const disabled = !account.active || ['PAUSED', 'CANCELLED', 'COMPLETED'].includes(campaign.status)
      || (job.stepKey !== 'initial' && !rule?.active);
    const status = suppressed || stopped ? 'SUPPRESSED' : disabled ? 'FAILED' : 'SENDING';
    const [updated] = await tx.emailJob.updateManyAndReturn({
      where: { id: jobId, workspaceId: job.workspaceId, status: 'CLAIMED', leaseToken, leaseExpiresAt: { gt: now } },
      data: status === 'SENDING' ? { status } : { status, leaseToken: null, leaseExpiresAt: null,
        lastErrorCode: status === 'SUPPRESSED' ? 'RECIPIENT_SUPPRESSED' : 'DELIVERY_DISABLED' },
    });
    if (!updated) return null;
    await tx.deliveryAttempt.updateMany({ where: { workspaceId: job.workspaceId, emailJobId: jobId, leaseToken, status: 'CLAIMED' },
      data: status === 'SENDING' ? { status, providerCalledAt: now } : { status, completedAt: now } });
    return updated;
  });
}

export async function completeEmailJob(jobId: string, leaseToken: string, providerMessageId?: string) {
  return getDatabase().$transaction(async (tx) => {
    const now = await databaseNow(tx);
    const [job] = await tx.emailJob.updateManyAndReturn({
      where: { id: jobId, status: 'SENDING', leaseToken, leaseExpiresAt: { gt: now } },
      data: { status: 'SENT', sentAt: now, providerMessageId, leaseToken: null, leaseExpiresAt: null, lastErrorCode: null },
    });
    if (!job) return null;
    await tx.deliveryAttempt.updateMany({ where: { workspaceId: job.workspaceId, emailJobId: job.id, leaseToken, status: 'SENDING' },
      data: { status: 'SENT', completedAt: now, providerMessageId } });
    await tx.campaignRecipient.updateMany({ where: { id: job.campaignRecipientId, workspaceId: job.workspaceId, status: 'PENDING' },
      data: { status: 'SENT', sentAt: now } });
    const recipient = await tx.campaignRecipient.findUniqueOrThrow({
      where: { workspaceId_id: { workspaceId: job.workspaceId, id: job.campaignRecipientId } },
      select: { contactId: true },
    });
    await tx.emailEvent.create({ data: { workspaceId: job.workspaceId, emailJobId: job.id,
      campaignRecipientId: job.campaignRecipientId, contactId: recipient.contactId,
      type: 'SENT', dedupKey: `sent:${job.deliveryId}`, providerMessageId, occurredAt: now } });
    return job;
  });
}

export async function failEmailJob(jobId: string, leaseToken: string, options: FailEmailJobOptions) {
  if (!/^[A-Z0-9_]{1,100}$/.test(options.errorCode)) throw new Error('Invalid errorCode');
  return getDatabase().$transaction(async (tx) => {
    const current = await tx.emailJob.findUnique({ where: { id: jobId } });
    if (!current || !['CLAIMED', 'SENDING'].includes(current.status)) return null;
    const now = await databaseNow(tx);
    const uncertain = current.status === 'SENDING' && !options.definitiveNonDelivery;
    const retry = !uncertain && options.retryable && current.attemptCount < current.maxAttempts;
    const status = uncertain ? 'UNCERTAIN' : retry ? 'RETRY' : 'FAILED';
    const [job] = await tx.emailJob.updateManyAndReturn({
      where: { id: jobId, status: current.status, leaseToken, leaseExpiresAt: { gt: now }, attemptCount: current.attemptCount },
      data: { status, lastErrorCode: options.errorCode, leaseToken: null, leaseExpiresAt: null,
        ...(retry ? { availableAt: new Date(now.getTime() + Math.min(3_600_000, 1000 * 2 ** (current.attemptCount - 1))) } : {}) },
    });
    if (!job) return null;
    await tx.deliveryAttempt.updateMany({ where: { workspaceId: job.workspaceId, emailJobId: job.id, leaseToken, status: { in: ['CLAIMED', 'SENDING'] } },
      data: { status: uncertain ? 'UNCERTAIN' : 'FAILED', completedAt: now, errorCode: options.errorCode } });
    return job;
  });
}

export async function recoverExpiredLeases(options: { limit?: number; workspaceId?: string } = {}) {
  const limit = positiveInteger(options.limit ?? 100, 1000, 'limit');
  return getDatabase().$transaction(async (tx) => {
    const now = await databaseNow(tx);
    const candidates = await tx.emailJob.findMany({ where: { workspaceId: options.workspaceId, status: { in: ['CLAIMED', 'SENDING'] }, leaseExpiresAt: { lte: now } },
      orderBy: [{ leaseExpiresAt: 'asc' }, { id: 'asc' }], take: limit });
    const recovered = [];
    for (const current of candidates) {
      const uncertain = current.status === 'SENDING';
      const status = uncertain ? 'UNCERTAIN' : current.attemptCount < current.maxAttempts ? 'RETRY' : 'FAILED';
      const [job] = await tx.emailJob.updateManyAndReturn({
        where: { id: current.id, status: current.status, leaseToken: current.leaseToken, leaseExpiresAt: { lte: now } },
        data: { status, leaseToken: null, leaseExpiresAt: null, availableAt: now,
          lastErrorCode: uncertain ? 'SEND_LEASE_EXPIRED' : 'CLAIM_LEASE_EXPIRED' },
      });
      if (!job) continue;
      await tx.deliveryAttempt.updateMany({ where: { workspaceId: job.workspaceId, emailJobId: job.id,
        leaseToken: current.leaseToken ?? undefined, status: { in: ['CLAIMED', 'SENDING'] } },
        data: { status: uncertain ? 'UNCERTAIN' : 'EXPIRED', completedAt: now, errorCode: job.lastErrorCode } });
      recovered.push(job);
    }
    return recovered;
  });
}
