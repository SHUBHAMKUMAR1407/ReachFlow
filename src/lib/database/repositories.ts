import { contactBudget, checkBudget } from '@/lib/billing/usage';
import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import type { ContactImportRecord, CampaignStatus } from '@/lib/persistence/interfaces';
import { getDatabase } from './client';
import { requirePermission, type DatabaseSession, type WorkspaceContext } from './authorization';
import { normalizeEmail, suppressEmail } from './suppression';
import { isSuppressed } from '@/lib/input-validation';

/** Allowlist is also exported for ownership/credential exposure tests. */
export const safeEmailAccountSelect = {
  id: true, workspaceId: true, name: true, provider: true, fromEmail: true,
  fromName: true, replyTo: true, active: true, createdAt: true, updatedAt: true,
} satisfies Prisma.EmailAccountSelect;

export function getWorkspaceRepositories(ctx: WorkspaceContext, db: DatabaseSession = getDatabase()) {
  // Snapshot identity so a caller cannot change scope after construction.
  const workspaceId = ctx.workspaceId;
  return {
    async findContact(id: string) {
      await requirePermission(ctx, 'contacts:read', db);
      return db.contact.findUnique({ where: { workspaceId_id: { workspaceId, id } } });
    },
    async listContacts(limit = 100) {
      await requirePermission(ctx, 'contacts:read', db);
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Invalid contact limit');
      return db.contact.findMany({ where: { workspaceId }, take: limit, orderBy: { id: 'asc' } });
    },
    async findCampaign(id: string) {
      await requirePermission(ctx, 'campaign:read', db);
      return db.campaign.findUnique({ where: { workspaceId_id: { workspaceId, id } } });
    },
    async listEmailAccounts() {
      await requirePermission(ctx, 'account:manage', db);
      return db.emailAccount.findMany({ where: { workspaceId }, select: safeEmailAccountSelect, orderBy: { id: 'asc' } });
    },
    async upsertContact(input: ContactImportRecord) {
      const normalizedEmail = normalizeEmail(input.email);
      // Never spread external input into Prisma: tenant/identity are server owned.
      const data = {
        email: normalizedEmail,
        ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
        ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
        ...(input.company !== undefined ? { company: input.company } : {}),
        ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
      };
      const persist = async (tx: Prisma.TransactionClient) => {
        await requirePermission(ctx, 'contacts:write', tx);
        const left = await contactBudget(tx,workspaceId);
        if (left<1 && !await tx.contact.findUnique({where:{workspaceId_normalizedEmail:{workspaceId,normalizedEmail}},select:{id:true}})) checkBudget(left);
        const contact = await tx.contact.upsert({
          where: { workspaceId_normalizedEmail: { workspaceId, normalizedEmail } },
          create: { workspaceId, normalizedEmail, ...data }, update: data,
        });
        if (isSuppressed(input.attributes || {})) {
          await suppressEmail(tx, workspaceId, normalizedEmail, 'MANUAL', 'contact-import');
        }
        // A later import with false flags never clears an authoritative suppression.
        return contact;
      };
      return '$transaction' in db ? db.$transaction(persist) : persist(db);
    },
    async getCampaignStatus(id: string): Promise<CampaignStatus | null> {
      await requirePermission(ctx, 'campaign:read', db);
      const campaign = await db.campaign.findUnique({
        where: { workspaceId_id: { workspaceId, id } },
        include: { _count: { select: { recipients: true } } },
      });
      if (!campaign) return null;
      // Count initial delivery jobs only: follow-ups must not inflate recipient totals.
      const jobs = await db.emailJob.groupBy({
        by: ['status'], where: { workspaceId, stepKey: 'initial', campaignRecipient: { campaignId: id, workspaceId } },
        _count: { _all: true },
      });
      const count = (status: string) => jobs.find(row => row.status === status)?._count._all ?? 0;
      const uncertain = count('UNCERTAIN');
      const queued = count('PENDING') + count('RETRY');
      const active = count('CLAIMED') + count('SENDING');
      const terminal = count('SENT') + count('FAILED') + count('SUPPRESSED');
      const status: CampaignStatus['status'] = uncertain > 0 || campaign.status === 'CANCELLED' ? 'failed'
        : active > 0 ? 'processing'
        : queued > 0 ? (terminal > 0 ? 'processing' : 'pending')
        : terminal > 0 || campaign.status === 'COMPLETED'
          || (campaign._count.recipients === 0 && campaign.status === 'RUNNING') ? 'completed'
        : 'pending';
      return {
        campaignId: id, subject: campaign.subject, recipientCount: campaign._count.recipients,
        sentCount: count('SENT'), failedCount: count('FAILED') + uncertain,
        status,
        ...(uncertain > 0 ? { error: 'Delivery outcome uncertain; manual review required.' } : {}),
        startedAt: campaign.startedAt?.toISOString() ?? '',
        ...(campaign.completedAt ? { completedAt: campaign.completedAt.toISOString() } : {}),
      };
    },
  };
}

export type WorkspaceRepositories = ReturnType<typeof getWorkspaceRepositories>;
