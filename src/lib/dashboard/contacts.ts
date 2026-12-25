import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { getWorkspaceRepositories } from '@/lib/database/repositories';
import { normalizeEmail } from '@/lib/database/suppression';
import type { PrismaClient } from '@/generated/prisma/client';

export async function importDashboardContacts(ctx: WorkspaceContext, value: unknown, db: PrismaClient = getDatabase()) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('Import 1–100 contacts per file');
  const rows = value.map((row: unknown) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid contact row');
    const entries = Object.entries(row);
    if (entries.length > 40 || entries.some(([key, cell]) => key.length > 80 || typeof cell !== 'string' || cell.length > 2000)) throw new Error('Invalid contact fields');
    const fields = Object.fromEntries(entries) as Record<string, string>;
    const email = normalizeEmail(fields.email || '');
    return { email, firstName: fields.firstName, lastName: fields.lastName, company: fields.company, attributes: fields };
  });
  return db.$transaction(async tx => {
    await requirePermission(ctx, 'contacts:write', tx);
    const repository = getWorkspaceRepositories(ctx, tx);
    for (const row of rows) await repository.upsertContact(row);
    await tx.auditLog.create({ data: { workspaceId: ctx.workspaceId, actorMemberId: ctx.memberId, actorUserId: ctx.userId,
      action: 'contacts.imported', entityType: 'Contact', metadata: { rows: rows.length } } });
    return { imported: rows.length };
  }, { timeout: 30000 });
}
