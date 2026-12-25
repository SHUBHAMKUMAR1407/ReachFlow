import 'server-only';
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import type { CampaignPage, OverviewData, PerformancePoint } from './types';

export function rangeDays(value: unknown): 7 | 30 | 90 {
  return String(value) === '7' ? 7 : String(value) === '90' ? 90 : 30;
}
export function pageNumber(value: unknown): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 10000 ? page : 1;
}
export function percentage(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : Math.round(numerator / denominator * 1000) / 10;
}
interface Aggregate { tracked:number; sent: number; delivered: number; opened: number; clicked: number; replied: number }

/** Send cohorts in UTC, including follow-ups. Observations count unique accepted jobs. */
export async function getOverview(ctx: WorkspaceContext, days: 7 | 30 | 90, db: PrismaClient = getDatabase(), now = new Date()): Promise<OverviewData> {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1));
  return db.$transaction(async tx => {
    await requirePermission(ctx, 'workspace:read', tx);
    const cohorts = Prisma.sql`
      WITH cohort AS (
        SELECT j."id", j."sentAt", a."trackingEnabled" FROM "EmailJob" j
        JOIN "CampaignRecipient" ar ON ar."id"=j."campaignRecipientId" AND ar."workspaceId"=j."workspaceId"
        JOIN "Campaign" a ON a."id"=ar."campaignId" AND a."workspaceId"=j."workspaceId"
        WHERE j."workspaceId" = ${ctx.workspaceId}::uuid AND j."status" = 'SENT'
        AND j."sentAt" >= ${from} AND j."sentAt" <= ${now}
      ), observations AS (
        SELECT e."emailJobId", bool_or(e."type" = 'DELIVERED' AND e."provider" = 'ses') AS delivered,
          bool_or(c."trackingEnabled" AND e."type" = 'OPENED') AS opened, bool_or(c."trackingEnabled" AND e."type" = 'CLICKED') AS clicked,
          bool_or(e."type" = 'REPLIED') AS replied
        FROM "EmailEvent" e JOIN cohort c ON c."id" = e."emailJobId"
        WHERE e."workspaceId" = ${ctx.workspaceId}::uuid AND e."occurredAt" <= ${now}
        GROUP BY e."emailJobId"
      )`;
    const daily = await tx.$queryRaw<(Aggregate & { date: string })[]>(Prisma.sql`${cohorts}
      SELECT to_char(c."sentAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
        count(*)::int AS sent, count(*) FILTER(WHERE c."trackingEnabled")::int AS tracked, count(*) FILTER (WHERE o.delivered)::int AS delivered,
        count(*) FILTER (WHERE o.opened)::int AS opened, count(*) FILTER (WHERE o.clicked)::int AS clicked,
        count(*) FILTER (WHERE o.replied)::int AS replied
      FROM cohort c LEFT JOIN observations o ON o."emailJobId" = c."id"
      GROUP BY date ORDER BY date`);
    const totals = daily.reduce<Aggregate>((sum, row) => ({ tracked:sum.tracked+row.tracked, sent: sum.sent + row.sent, delivered: sum.delivered + row.delivered,
      opened: sum.opened + row.opened, clicked: sum.clicked + row.clicked, replied: sum.replied + row.replied }), { tracked:0, sent: 0, delivered: 0, opened: 0, clicked: 0, replied: 0 });
    const [{ activeCampaigns, contacts, accounts, campaigns }] = await tx.$queryRaw<
      { activeCampaigns:number; contacts:number; accounts:number; campaigns:number }[]
    >`SELECT count(*) FILTER (WHERE "status" IN ('RUNNING', 'SCHEDULED'))::int AS "activeCampaigns",
        count(*)::int AS campaigns,
        (SELECT count(*)::int FROM "Contact" WHERE "workspaceId"=${ctx.workspaceId}::uuid) AS contacts,
        (SELECT count(*)::int FROM "EmailAccount" WHERE "workspaceId"=${ctx.workspaceId}::uuid AND "active") AS accounts
      FROM "Campaign" WHERE "workspaceId"=${ctx.workspaceId}::uuid`;
    const byDate = new Map(daily.map(row => [row.date,row]));
    const series: PerformancePoint[] = Array.from({ length: days }, (_, index) => {
      const date = new Date(from.getTime() + index * 86400000).toISOString().slice(0, 10);
      const row = byDate.get(date);
      return { date, sent: row?.sent || 0, opened: row?.opened || 0, clicked: row?.clicked || 0, replied: row?.replied || 0 };
    });
    return { metrics: { ...totals, openRate: percentage(totals.opened, totals.tracked), clickRate: percentage(totals.clicked, totals.tracked),
      replyRate: percentage(totals.replied, totals.sent), activeCampaigns, contacts, accounts, campaigns }, series,
      from: from.toISOString(), through: now.toISOString(), days };
  }, { isolationLevel: 'RepeatableRead' });
}

/** Paginated campaigns, with all-time initial-delivery statistics only. */
export async function getCampaigns(ctx: WorkspaceContext, requestedPage = 1, db: PrismaClient = getDatabase()): Promise<CampaignPage> {
  return db.$transaction(async tx => {
    await requirePermission(ctx, 'workspace:read', tx);
    const total = await tx.campaign.count({ where: { workspaceId: ctx.workspaceId } });
    const pages = Math.max(1, Math.ceil(total / 10)), page = Math.min(pageNumber(requestedPage), pages);
    const records = await tx.campaign.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * 10, take: 10,
      select: { id: true, name: true, status: true, updatedAt: true, _count: { select: { recipients: true } } } });
    const stats = records.length ? await tx.$queryRaw<{ id: string; sent: number; opened: number; replied: number }[]>(Prisma.sql`
      SELECT r."campaignId" AS id, count(DISTINCT j."id")::int AS sent,
        count(DISTINCT j."id") FILTER (WHERE e."type" = 'OPENED' AND EXISTS (SELECT 1 FROM "Campaign" p WHERE p."workspaceId"=r."workspaceId" AND p."id"=r."campaignId" AND p."trackingEnabled"))::int AS opened,
        count(DISTINCT j."id") FILTER (WHERE e."type" = 'REPLIED')::int AS replied
      FROM "CampaignRecipient" r LEFT JOIN "EmailJob" j ON j."campaignRecipientId" = r."id"
        AND j."workspaceId" = ${ctx.workspaceId}::uuid AND j."stepKey" = 'initial' AND j."status" = 'SENT'
      LEFT JOIN "EmailEvent" e ON e."emailJobId" = j."id" AND e."workspaceId" = ${ctx.workspaceId}::uuid
      WHERE r."workspaceId" = ${ctx.workspaceId}::uuid AND r."campaignId" IN (${Prisma.join(records.map(item => Prisma.sql`${item.id}::uuid`))})
      GROUP BY r."campaignId"`) : [];
    return { total, pages, page, rows: records.map(record => {
      const row = stats.find(item => item.id === record.id);
      return { id: record.id, name: record.name, status: record.status, updatedAt: record.updatedAt.toISOString(), recipients: record._count.recipients,
        sent: row?.sent || 0, openRate: percentage(row?.opened || 0, row?.sent || 0), replyRate: percentage(row?.replied || 0, row?.sent || 0) };
    }) };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function getRecords(ctx: WorkspaceContext, module: string, requestedPage = 1, db: PrismaClient = getDatabase()) {
  await requirePermission(ctx, module === 'templates' ? 'template:read' : module === 'automation' ? 'automation:read' : module === 'suppression' ? 'suppression:manage' : 'contacts:read', db);
  const workspaceId = ctx.workspaceId, page = pageNumber(requestedPage), skip = (page - 1) * 20;
  if (module === 'contacts') return { total: await db.contact.count({ where: { workspaceId } }), rows: (await db.contact.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, skip, take: 20,
    select: { email: true, firstName: true, lastName: true, company: true, createdAt: true } })).map(row => [row.email, [row.firstName, row.lastName].filter(Boolean).join(' ') || '-', row.company || '-', row.createdAt.toISOString()]) };
  if (module === 'templates') return { total: await db.emailTemplate.count({ where: { workspaceId } }), rows: (await db.emailTemplate.findMany({ where: { workspaceId }, orderBy: { updatedAt: 'desc' }, skip, take: 20,
    select: { name: true, subject: true, updatedAt: true } })).map(row => [row.name, row.subject, row.updatedAt.toISOString()]) };
  if (module === 'inbox') return { total: await db.emailEvent.count({ where: { workspaceId, type: 'REPLIED' } }), rows: (await db.emailEvent.findMany({ where: { workspaceId, type: 'REPLIED' }, orderBy: { occurredAt: 'desc' }, skip, take: 20,
    select: { occurredAt: true, provider: true, campaignRecipient: { select: { normalizedEmail: true, campaign: { select: { name: true } } } } } })).map(row => [row.campaignRecipient?.normalizedEmail || 'Unknown contact', row.campaignRecipient?.campaign.name || '-', row.provider || '-', row.occurredAt.toISOString()]) };
  if (module === 'automation') return { total: await db.followUpRule.count({ where: { workspaceId } }), rows: (await db.followUpRule.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, skip, take: 20,
    select: { stepKey: true, delaySeconds: true, active: true, stopOnReply: true, campaign: { select: { name: true } } } })).map(row => [row.campaign.name, row.stepKey, `${row.delaySeconds / 3600} hours`, row.stopOnReply ? 'Stop on reply' : 'Reply does not stop rule', row.active ? 'Active' : 'Disabled']) };
  if (module === 'suppression') return { total: await db.suppressionEntry.count({ where: { workspaceId } }), rows: (await db.suppressionEntry.findMany({ where: { workspaceId }, orderBy: { suppressedAt: 'desc' }, skip, take: 20,
    select: { normalizedEmail: true, reason: true, active: true, suppressedAt: true } })).map(row => [row.normalizedEmail, row.reason, row.active ? 'Suppressed' : 'Inactive', row.suppressedAt.toISOString()]) };
  throw new Error('Unknown dashboard module');
}
