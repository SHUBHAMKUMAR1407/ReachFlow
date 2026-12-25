import { permitted } from '@/lib/auth/permissions';
import { availableSenders } from '@/lib/database/sender';
import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { Prisma } from '@/generated/prisma/client';
import { id, text, csv, ManagementError } from './validation';
import type { ManagementData, ManagementModule, ComposerData } from './types';
export const modulePermission = {
  campaigns:'campaign:read', contacts:'contacts:read', lists:'contacts:read', templates:'template:read',
  automation:'automation:write', inbox:'contacts:read', suppression:'suppression:manage',
} as const;

export async function managementData(ctx: WorkspaceContext, module: ManagementModule, params: URLSearchParams, allContacts = false): Promise<ManagementData> {
  const db = getDatabase(); await requirePermission(ctx, modulePermission[module], db);
  if (allContacts) await requirePermission(ctx, 'contacts:export', db);
  const workspaceId = ctx.workspaceId;
  const query = text(params.get('q') ?? '', 200, false);
  const search = query.replace(/[\\%_]/g, character => '\\' + character);
  const archivedAt = params.get('archived') === 'true' ? undefined : null;
  const page = Number(params.get('page') ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 10000) throw new ManagementError('Invalid page');
  for (const [key, values] of Object.entries({ order: ['asc','desc'], sort: ['updated','name'], archived: ['true','false'] })) {
    if (params.has(key) && !values.includes(params.get(key)!)) throw new ManagementError('Invalid ' + key);
  }
  const statusFilters: Partial<Record<ManagementModule, string[]>> = {
    automation: ['active','paused'], inbox: ['unread'],
  };
  const filter = params.get('status');
  if (filter && statusFilters[module] && !statusFilters[module]?.includes(filter)) {
    throw new ManagementError('Invalid status');
  }
  if (allContacts && module !== 'contacts') throw new ManagementError('Invalid export module');
  if (params.has('export') && params.get('export') !== 'csv') throw new ManagementError('Invalid export format');
  const skip = allContacts ? 0 : (page - 1) * 25, take = allContacts ? 5001 : 25;
  const direction = params.get('order') === 'asc' ? 'asc' : 'desc';
  let rows: unknown[], total: number;
  if (module === 'campaigns') {
    const status = params.get('status');
    if (status && !['DRAFT','SCHEDULED','RUNNING','PAUSED','COMPLETED','FAILED','CANCELLED'].includes(status)) throw new ManagementError('Invalid campaign status');
    for (const key of ['since','until']) {
      const date = params.get(key);
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)) {
        throw new ManagementError('Invalid date');
      }
    }
    const since = params.get('since') ? new Date(params.get('since')!) : undefined, until = params.get('until') ? new Date(params.get('until')! + 'T23:59:59.999Z') : undefined;
    if (since && until && since > until) throw new ManagementError('Invalid date');
    const where: Prisma.CampaignWhereInput = { workspaceId, workflow:false, archivedAt, OR: [{ name: { contains: search, mode: 'insensitive' } }, { subject: { contains: search, mode: 'insensitive' } }], ...(status ? { status: status as Prisma.CampaignWhereInput['status'] } : {}), createdAt: { gte: since, lte: until } };
    total = await db.campaign.count({ where }); rows = await db.campaign.findMany({ where, skip, take, orderBy: params.get('sort') === 'name' ? [{ name: direction }, { id: 'asc' }] : [{ updatedAt: direction }, { id: 'asc' }], select: { id: true, name: true, status: true, revision: true, managed: true, archivedAt: true, scheduledAt: true, updatedAt: true, _count: { select: { recipients: true } } } });
  } else if (module === 'contacts') {
    const list = params.get('list'), tag = params.get('tag'), subscription = params.get('status');
    if (subscription && !['eligible','suppressed'].includes(subscription)) throw new ManagementError('Invalid subscription filter');
    if (tag) text(tag, 50);
    // Keep both sides of the suppression lookup tenant-scoped. Only page IDs cross the adapter;
    // serializing every suppressed address can exceed PostgreSQL's parameter limit.
    const contactListId = list ? id(list) : null;
    const order = params.get('sort') === 'name' ? Prisma.sql`c."firstName"` : Prisma.sql`c."createdAt"`;
    const sort = direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const pattern = '%'+search+'%';
    const criteria = Prisma.sql`
      FROM "Contact" c
      WHERE c."workspaceId"=${workspaceId}::uuid
      ${archivedAt === null ? Prisma.sql`AND c."archivedAt" IS NULL` : Prisma.empty}
      ${contactListId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "ContactListMember" m
        WHERE m."workspaceId"=c."workspaceId" AND m."contactId"=c.id
        AND m."contactListId"=${contactListId}::uuid)` : Prisma.empty}
      ${tag ? Prisma.sql`AND c.tags @> ARRAY[${tag}]::text[]` : Prisma.empty}
      ${query ? Prisma.sql`AND (c.email ILIKE ${pattern} OR c."firstName" ILIKE ${pattern}
        OR c."lastName" ILIKE ${pattern} OR c.company ILIKE ${pattern}
        OR c."jobTitle" ILIKE ${pattern} OR c.phone ILIKE ${pattern})` : Prisma.empty}
      AND EXISTS (SELECT 1 FROM "SuppressionEntry" block
        WHERE block."workspaceId"=c."workspaceId" AND block."normalizedEmail"=c."normalizedEmail"
        AND block.active) = ${subscription === 'suppressed'}`;
    const subset = subscription ? await db.$transaction(async tx => {
      const [count] = await tx.$queryRaw<{ n:number }[]>(Prisma.sql`SELECT count(*)::int AS n ${criteria}`);
      if (allContacts && count.n>5000) throw new ManagementError('Narrow your filters to 5,000 contacts or fewer');
      const matches = await tx.$queryRaw<{ id:string }[]>(Prisma.sql`SELECT c.id ${criteria}
        ORDER BY ${order} ${sort}, c.id ASC LIMIT ${take} OFFSET ${skip}`);
      return { total:count.n, ids:matches.map(row=>row.id) };
    }, {isolationLevel:'RepeatableRead'}) : null;
    const where: Prisma.ContactWhereInput = { workspaceId, archivedAt, OR: ['email','firstName','lastName','company','jobTitle','phone'].map(key => ({ [key]: { contains: search, mode: 'insensitive' } })),
      ...(list ? { listMemberships: { some: { workspaceId, contactListId: id(list) } } } : {}), ...(tag ? { tags: { has: tag.slice(0, 50) } } : {}),
      ...(subset ? { id: { in: subset.ids } } : {}) };
    total = subset?.total ?? await db.contact.count({ where });
    const contacts = await db.contact.findMany({ where, skip:subset ? 0 : skip, take,
      include: { listMemberships: { where: { workspaceId }, select: { contactList: { select: { id: true, name: true } } } } }, orderBy: params.get('sort') === 'name' ? [{ firstName: direction }, { id: 'asc' }] : [{ createdAt: direction }, { id: 'asc' }] });
    if (allContacts && contacts.length > 5000) throw new ManagementError('Narrow your filters to 5,000 contacts or fewer');
    const entries = await db.suppressionEntry.findMany({ where: { workspaceId, active: true, normalizedEmail: { in: contacts.map(c => c.normalizedEmail) } }, select: { normalizedEmail: true, reason: true } });
    const reasons = new Map(entries.map(entry => [entry.normalizedEmail, entry.reason]));
    rows = contacts.map(({ listMemberships, ...contact }) => ({
      ...contact, lists: listMemberships.map(member => member.contactList),
      suppression: reasons.get(contact.normalizedEmail) || 'Not suppressed',
    }));
  } else if (module === 'lists') {
    const where = { workspaceId, name: { contains: search, mode: 'insensitive' as const } };
    total = await db.contactList.count({ where }); rows = await db.contactList.findMany({ where, skip, take, orderBy: [{ name: direction }, { id: 'asc' }], include: { _count: { select: { members: true } } } });
  } else if (module === 'templates') {
    const where = { workspaceId, archivedAt, name: { contains: search, mode: 'insensitive' as const }, ...(params.get('category') ? { category: params.get('category')!.slice(0, 60) } : {}) };
    total = await db.emailTemplate.count({ where }); rows = await db.emailTemplate.findMany({ where, skip, take, orderBy: [{ updatedAt: direction }, { id: 'asc' }] });
  } else if (module === 'automation') {
    const where = { workspaceId, campaign: { workflow:false, name: { contains: search, mode: 'insensitive' as const }, archivedAt: null }, ...(params.get('status') === 'paused' ? { active: false } : params.get('status') === 'active' ? { active: true } : {}) };
    total = await db.followUpRule.count({ where }); rows = await db.followUpRule.findMany({ where, skip, take, orderBy: [{ campaignId: 'asc' }, { sequencePosition: 'asc' }], include: { campaign: { select: { id: true, name: true, status: true } } } });
  } else if (module === 'inbox') {
    const where: Prisma.EmailEventWhereInput = { workspaceId, type: 'REPLIED', ...(params.get('status') === 'unread' ? { readAt: null } : {}), campaignRecipient: { workspaceId, ...(params.get('contact') ? { contactId: id(params.get('contact')) } : {}), normalizedEmail: { contains: search, mode: 'insensitive' } } };
    total = await db.emailEvent.count({ where }); rows = await db.emailEvent.findMany({ where, skip, take, orderBy: [{ occurredAt: direction }, { id: direction }], select: { id: true, readAt: true, occurredAt: true, provider: true, campaignRecipient: { select: { contactId: true, normalizedEmail: true, campaign: { select: { id: true, name: true } } } } } });
  } else {
    const reason = params.get('status');
    if (reason && !['UNSUBSCRIBE','BOUNCE','COMPLAINT','MANUAL'].includes(reason)) throw new ManagementError('Invalid suppression reason');
    const where: Prisma.SuppressionEntryWhereInput = { workspaceId, normalizedEmail: { contains: search, mode: 'insensitive' }, ...(reason ? { reason: reason as Prisma.SuppressionEntryWhereInput['reason'] } : {}) };
    total = await db.suppressionEntry.count({ where }); rows = await db.suppressionEntry.findMany({ where, skip, take, orderBy: [{ suppressedAt: direction }, { id: 'asc' }], select: { id: true, normalizedEmail: true, active: true, reason: true, suppressedAt: true, source: true } });
  }
  return JSON.parse(JSON.stringify({ rows, total, page, pages: Math.max(1, Math.ceil(total / 25)) })) as ManagementData;
}
export async function contactCsv(ctx: WorkspaceContext, params: URLSearchParams) {
  const { rows } = await managementData(ctx, 'contacts', params, true);
  const fields = ['email','firstName','lastName','company','jobTitle','phone','tags','lists','suppression','archivedAt','attributes'];
  return csv([fields, ...rows.map(row => fields.map(key => {
    const value = row[key];
    if (key === 'attributes') return JSON.stringify(value);
    if (key === 'lists' && Array.isArray(value)) return value.map(list => list.name).join(', ');
    return Array.isArray(value) ? value.join(', ') : value;
  }))]);
}

export async function composerData(ctx: WorkspaceContext, campaignId?: string): Promise<ComposerData> {
  const db = getDatabase(); const role = await requirePermission(ctx, 'campaign:write', db);
  const audience = permitted(role, 'campaign:send');
  const [contacts, lists, accounts, templates, campaign] = await Promise.all([
    audience ? db.contact.findMany({ where: { workspaceId: ctx.workspaceId, archivedAt: null }, take: 1000, orderBy: { email: 'asc' }, select: { id: true, email: true, firstName: true, company: true, attributes: true } }) : [],
    audience ? db.contactList.findMany({ where: { workspaceId: ctx.workspaceId }, take: 1000, select: { id: true, name: true } }) : [],
    audience ? availableSenders(db,ctx.workspaceId) : [],
    db.emailTemplate.findMany({ where: { workspaceId: ctx.workspaceId, archivedAt: null }, take: 200, orderBy: [{ updatedAt:'desc' },{ id:'asc' }], select: { id: true, name: true, subject: true, htmlBody: true, editorBlocks: true, revision: true, category: true } }),
    campaignId ? db.campaign.findFirst({ where: { workspaceId: ctx.workspaceId, id: id(campaignId), workflow:false, status: 'DRAFT', archivedAt: null }, select: { id: true, revision: true, name: true, subject: true, htmlContent: true, emailAccountId: true, trackingEnabled: true, editorBlocks: true, recipients: { select: { contactId: true } }, followUpRules: { orderBy: { sequencePosition: 'asc' }, select: { subject: true, htmlBody: true, delaySeconds: true, active: true } } } }) : undefined,
  ]);
  if (campaignId && !campaign) throw new ManagementError('Draft unavailable');
  const fieldNames = new Set<string>();
  const choices = contacts.map(({attributes, ...choice}) => {
    if (attributes && !Array.isArray(attributes) && typeof attributes === 'object') {
      for (const key of Object.keys(attributes)) {
        if (/^[a-zA-Z][a-zA-Z0-9_ -]{0,79}$/.test(key)) fieldNames.add(key);
      }
    }
    return choice;
  });
  return JSON.parse(JSON.stringify({ canSend: audience, contacts: choices, fields: [...fieldNames].sort().slice(0,200), lists, accounts, templates, ...(campaign ? { campaign: audience ? campaign : { ...campaign, emailAccountId: null, recipients: [], followUpRules: [] } } : {}) })) as ComposerData;
}
export async function contactActivity(ctx: WorkspaceContext, contactId: string) {
  const db = getDatabase(); await requirePermission(ctx, 'contacts:read', db);
  if (!await db.contact.findFirst({ where: { id: id(contactId), workspaceId: ctx.workspaceId } })) throw new ManagementError('Contact unavailable');
  return db.emailEvent.findMany({ where: { workspaceId: ctx.workspaceId, OR: [{ contactId }, { campaignRecipient: { workspaceId: ctx.workspaceId, contactId } }] }, select: { id: true, type: true, occurredAt: true, campaignRecipient: { select: { campaign: { select: { name: true } } } } }, orderBy: { occurredAt: 'desc' }, take: 100 });
}
