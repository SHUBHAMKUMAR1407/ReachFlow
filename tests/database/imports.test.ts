import 'server-only';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { getWorkspaceRepositories } from '../../src/lib/database/repositories';

const db = createTestDatabase();
after(() => db.$disconnect());
test('explicit imports preserve positive suppression flags and cannot clear active suppression', async () => {
  const { workspace, user } = await createWorkspaceFixture(db);
  const context = await requireWorkspaceMembership(user.id, workspace.id, 'contacts:write', db);
  const repositories = getWorkspaceRepositories(context, db);
  const email = 'imported@example.invalid';
  await repositories.upsertContact({ email, attributes: { suppressed: 'TRUE' } });
  assert.equal((await db.suppressionEntry.findUniqueOrThrow({ where: { workspaceId_normalizedEmail: { workspaceId: workspace.id, normalizedEmail: email } } })).active, true);
  await repositories.upsertContact({ email, attributes: { suppressed: 'FALSE', complaint: 'FALSE' } });
  assert.equal((await db.suppressionEntry.findUniqueOrThrow({ where: { workspaceId_normalizedEmail: { workspaceId: workspace.id, normalizedEmail: email } } })).active, true);
});
