import { contactBudget, checkBudget } from '@/lib/billing/usage';
import 'server-only';
import { isSuppressed } from '@/lib/input-validation';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { getWorkspaceRepositories } from '@/lib/database/repositories';
import { normalizeEmail, suppressEmail, lockEmail } from '@/lib/database/suppression';
import { audit, campaignLock } from './campaigns';
import { ManagementError, object, text, id, ids, attributes } from './validation';
export { manageSending as saveAccount } from './sending';
function contactEmail(input: unknown) {
  try { return normalizeEmail(text(input, 320)); }
  catch { throw new ManagementError('Enter a valid email address'); }
}

function contactTags(input: unknown) {
  const tags = [...new Set(text(input, 1000, false).split(',').map(tag => tag.trim()).filter(Boolean))];
  if (tags.length > 20 || tags.some(tag => tag.length > 50)) throw new ManagementError('Use up to 20 tags, each 50 characters');
  return tags;
}

export async function manageContact(ctx: WorkspaceContext, input: unknown) {
  const v = object(input), action = text(v.action, 30);
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx, 'contacts:write', tx);
    if (action === 'archive') {
      if (v.confirm !== true) throw new ManagementError('Confirm contact archiving');
      const selected = ids(v.ids, 500);
      if (!selected.length || await tx.contact.count({ where: { workspaceId: ctx.workspaceId, id: { in: selected } } }) !== selected.length) throw new ManagementError('Contact unavailable');
      await tx.contact.updateMany({ where: { workspaceId: ctx.workspaceId, id: { in: selected } }, data: { archivedAt: new Date() } });
      for (const contactId of selected) await audit(tx, ctx, 'contact.archived', 'Contact', contactId);
      return { archived: selected.length };
    }
    if (action === 'unsubscribe') {
      await requirePermission(ctx, 'suppression:manage', tx);
      if (v.confirm !== true) throw new ManagementError('Confirm the unsubscribe request');
      const evidence = text(v.evidence, 1000);
      const contactId = id(v.id);
      await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "workspaceId"=${ctx.workspaceId}::uuid AND "id"=${contactId}::uuid FOR UPDATE`;
      const contact = await tx.contact.findFirst({ where: { workspaceId: ctx.workspaceId, id: contactId } });
      if (!contact || contact.normalizedEmail !== text(v.email, 320)) throw new ManagementError('Contact changed. Refresh before confirming.');
      await lockEmail(tx, ctx.workspaceId, contact.normalizedEmail);
      const prior = await tx.suppressionEntry.findUnique({
        where: { workspaceId_normalizedEmail: { workspaceId: ctx.workspaceId, normalizedEmail: contact.normalizedEmail } },
      });
      if (!prior?.active) await suppressEmail(tx, ctx.workspaceId, contact.normalizedEmail, 'UNSUBSCRIBE', 'contact-request');
      await tx.campaignRecipient.updateMany({
        where: { workspaceId: ctx.workspaceId, contactId, normalizedEmail: contact.normalizedEmail, status: { notIn: ['BOUNCED','COMPLAINED'] } },
        data: { status: 'UNSUBSCRIBED' },
      });
      const dedupKey = 'contact-request:' + contactId + ':' + contact.normalizedEmail;
      await tx.emailEvent.upsert({
        where: { workspaceId_dedupKey: { workspaceId: ctx.workspaceId, dedupKey } },
        create: { workspaceId: ctx.workspaceId, contactId, type: 'UNSUBSCRIBED', dedupKey }, update: {},
      });
      await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorUserId: ctx.userId, actorMemberId: ctx.memberId,
        action: 'contact.unsubscribed', entityType: 'Contact', entityId: contactId, metadata: { evidence, email: contact.normalizedEmail } } });
      return { suppressed: true };
    }
    if (action !== 'save') throw new ManagementError('Invalid contact action');
    const email = contactEmail(v.email);
    const contactId = v.id === undefined ? undefined : id(v.id);
    if (contactId) {
      await tx.$queryRaw`SELECT "id" FROM "Contact" WHERE "workspaceId"=${ctx.workspaceId}::uuid AND "id"=${contactId}::uuid FOR UPDATE`;
    }
    const prior = contactId ? await tx.contact.findFirst({ where: { id: contactId, workspaceId: ctx.workspaceId, archivedAt: null } }) : null;
    if (contactId && !prior) throw new ManagementError('Contact unavailable');
    const duplicate = await tx.contact.findUnique({ where: { workspaceId_normalizedEmail: { workspaceId: ctx.workspaceId, normalizedEmail: email } }, select: { id: true } });
    if (duplicate && duplicate.id !== contactId) throw new ManagementError('A contact with this email already exists');
    if (prior && prior.normalizedEmail !== email) {
      for (const address of [prior.normalizedEmail,email].sort()) await lockEmail(tx,ctx.workspaceId,address);
      const blocked = await tx.suppressionEntry.findUnique({where:{workspaceId_normalizedEmail:{workspaceId:ctx.workspaceId,normalizedEmail:prior.normalizedEmail}}});
      const destination = await tx.suppressionEntry.findUnique({where:{workspaceId_normalizedEmail:{workspaceId:ctx.workspaceId,normalizedEmail:email}}});
      if(blocked?.active && !destination?.active) await suppressEmail(tx,ctx.workspaceId,email,blocked.reason,'contact-address-change');
    }
    const tags = contactTags(v.tags ?? '');
    const data = { email, normalizedEmail: email, firstName: text(v.firstName ?? '', 150, false), lastName: text(v.lastName ?? '', 150, false), company: text(v.company ?? '', 200, false),
      jobTitle: text(v.jobTitle ?? '', 150, false), phone: text(v.phone ?? '', 50, false), tags, attributes: attributes(v.attributes) };
    if (!prior) checkBudget(await contactBudget(tx,ctx.workspaceId));
    const contact = prior ? await tx.contact.update({ where: { id: prior.id }, data }) : await tx.contact.create({ data: { ...data, workspaceId: ctx.workspaceId } });
    await audit(tx, ctx, 'contact.saved', 'Contact', contact.id); return { id: contact.id };
  });
}
export async function manageList(ctx: WorkspaceContext, input: unknown) {
  const v = object(input), action = text(v.action, 30);
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx, 'contacts:write', tx);
    if (action === 'create') {
      const list = await tx.contactList.create({ data: { workspaceId: ctx.workspaceId, name: text(v.name), description: text(v.description ?? '', 1000, false) } });
      await audit(tx, ctx, 'list.created', 'ContactList', list.id); return { id: list.id };
    }
    const listId = id(v.id);
    await tx.$queryRaw`SELECT "id" FROM "ContactList" WHERE "id"=${listId}::uuid AND "workspaceId"=${ctx.workspaceId}::uuid FOR UPDATE`;
    if (!await tx.contactList.findFirst({ where: { id: listId, workspaceId: ctx.workspaceId } })) throw new ManagementError('List unavailable');
    if (action === 'rename') await tx.contactList.update({ where: { id: listId }, data: { name: text(v.name) } });
    else if (action === 'delete') {
      if (v.confirm !== true) throw new ManagementError('Confirm list deletion');
      if (await tx.campaign.count({ where: { workspaceId: ctx.workspaceId, contactListId: listId } })) throw new ManagementError('A historical campaign references this list; retain it for audit');
      await tx.contactListMember.deleteMany({ where: { workspaceId: ctx.workspaceId, contactListId: listId } });
      await tx.contactList.delete({ where: { id: listId } });
    } else if (['add','remove'].includes(action)) {
      const contactIds = ids(v.contactIds, 500);
      if (await tx.contact.count({ where: { workspaceId: ctx.workspaceId, id: { in: contactIds }, archivedAt: null } }) !== contactIds.length) throw new ManagementError('Contact unavailable');
      if (action === 'add') await tx.contactListMember.createMany({ data: contactIds.map(contactId => ({ workspaceId: ctx.workspaceId, contactListId: listId, contactId })), skipDuplicates: true });
      else await tx.contactListMember.deleteMany({ where: { workspaceId: ctx.workspaceId, contactListId: listId, contactId: { in: contactIds } } });
    } else throw new ManagementError('Invalid list action');
    await audit(tx, ctx, `list.${action}`, 'ContactList', listId); return { id: listId };
  });
}
export { manageTemplate } from './templates';
export async function manageAutomation(ctx: WorkspaceContext, input: unknown) {
  const v = object(input), ruleId = id(v.id);
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx, 'automation:write', tx);
    const initial = await tx.followUpRule.findFirst({ where: { workspaceId: ctx.workspaceId, id: ruleId }, select: { campaignId: true } });
    if (!initial) throw new ManagementError('Follow-up unavailable');
    await campaignLock(tx, ctx.workspaceId, initial.campaignId);
    const rule = await tx.followUpRule.findFirstOrThrow({ where: { workspaceId: ctx.workspaceId, id: ruleId }, include: { campaign: true } });
    if (rule.campaign.workflow || rule.campaign.archivedAt || ['CANCELLED','COMPLETED','FAILED'].includes(rule.campaign.status)) throw new ManagementError('Campaign is no longer eligible');
    if (v.action !== 'toggle' || typeof v.active !== 'boolean' || v.confirm !== true) throw new ManagementError('Confirm follow-up state change');
    await tx.followUpRule.update({ where: { id: ruleId }, data: { active: v.active } });
    await tx.campaign.update({where:{id:initial.campaignId},data:{revision:{increment:1}}});
    await audit(tx, ctx, v.active ? 'automation.enabled' : 'automation.paused', 'Campaign', initial.campaignId);
    return { id: ruleId };
  });
}
export async function manualSuppression(ctx: WorkspaceContext, input: unknown) {
  const v = object(input), email = contactEmail(v.email), evidence = text(v.evidence, 1000);
  if (v.confirm !== true) throw new ManagementError('Confirm suppression');
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx, 'suppression:manage', tx);
    await lockEmail(tx,ctx.workspaceId,email);
    const prior = await tx.suppressionEntry.findUnique({ where: { workspaceId_normalizedEmail: { workspaceId: ctx.workspaceId, normalizedEmail: email } } });
    if (!prior?.active) await suppressEmail(tx, ctx.workspaceId, email, 'MANUAL', 'workspace-manager');
    await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorUserId: ctx.userId, actorMemberId: ctx.memberId, action: 'suppression.manual', entityType: 'SuppressionEntry', metadata: { email, evidence } } });
    return { suppressed: true };
  });
}
export async function importContacts(ctx: WorkspaceContext, input: unknown) {
  const v = object(input);
  if (!Array.isArray(v.rows) || v.rows.length < 1 || v.rows.length > 500 || (v.duplicates !== 'skip' && v.duplicates !== 'update')) throw new ManagementError('Import 1–500 rows and choose duplicate handling');
  const seen = new Set<string>(), flagged = new Set<string>(), errors: { row: number; error: string }[] = [];
  const rows: { line: number; email: string; fields: Record<string, string>; tags?: string[] }[] = [];
  const limits = { firstName: 150, lastName: 150, company: 200, jobTitle: 150, phone: 50 };
  for (const [index, row] of v.rows.entries()) {
    try {
      const fields = attributes(row), email = contactEmail(fields.email);
      for (const [field, limit] of Object.entries(limits)) {
        if (fields[field] !== undefined) text(fields[field], limit, false);
      }
      const tags = fields.tags === undefined ? undefined : contactTags(fields.tags);
      if (isSuppressed(fields)) flagged.add(email);
      if (seen.has(email)) { errors.push({ row: index + 2, error: 'Duplicate within file' }); continue; }
      seen.add(email); rows.push({ line: index + 2, email, fields, tags });
    } catch (error) {
      errors.push({ row: index + 2, error: error instanceof ManagementError ? error.message : 'Invalid email or fields' });
    }
  }
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx, 'contacts:write', tx);
    await contactBudget(tx,ctx.workspaceId);
    const repositories = getWorkspaceRepositories(ctx, tx);
    let imported = 0, skipped = 0;
    // Use a consistent lock order when overlapping imports update the same addresses.
    rows.sort((a,b) => a.email < b.email ? -1 : a.email > b.email ? 1 : 0);
    for (const { line, email, fields, tags } of rows) {
      if (flagged.has(email)) {
        await lockEmail(tx, ctx.workspaceId, email);
        const block = await tx.suppressionEntry.findUnique({
          where: { workspaceId_normalizedEmail: { workspaceId: ctx.workspaceId, normalizedEmail: email } },
        });
        if (!block?.active) await suppressEmail(tx, ctx.workspaceId, email, 'MANUAL', 'contact-import');
      }
      const prior = await tx.contact.findUnique({ where: { workspaceId_normalizedEmail: { workspaceId: ctx.workspaceId, normalizedEmail: email } }, select: { id: true, archivedAt: true, attributes: true } });
      if (prior && (v.duplicates === 'skip' || prior.archivedAt)) { skipped++; continue; }
      const custom = Object.fromEntries(Object.entries(fields).filter(([key]) =>
        !Object.hasOwn(limits, key) && !['email','tags','suppressed','unsubscribed','bounced','complaint'].includes(key.toLowerCase())));
      const merged = { ...object(prior?.attributes ?? {}), ...custom };
      if (Object.keys(merged).length > 40) {
        errors.push({ row: line, error: 'Exceeds 40 custom fields' });
        continue;
      }
      const contact = await repositories.upsertContact({
        email, firstName: fields.firstName, lastName: fields.lastName, company: fields.company,
        attributes: merged as Record<string, string>,
      });
      await tx.contact.update({
        where: { id: contact.id, workspaceId: ctx.workspaceId },
        data: { jobTitle: fields.jobTitle, phone: fields.phone, tags },
      });
      imported++;
    }
    errors.sort((a,b) => a.row - b.row);
    await audit(tx, ctx, 'contacts.csv-import', 'Contact'); return { imported, skipped, invalid: errors.length, errors };
  }, { timeout: 30000 });
}
