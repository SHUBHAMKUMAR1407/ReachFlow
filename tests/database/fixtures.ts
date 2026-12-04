import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

export function assertTestDatabaseUrl(value: string | undefined): string {
  if (!value) throw new Error('REACHFLOW_TEST_DATABASE_URL is mandatory; run scripts/test-database.mjs');
  const url = new URL(value);
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
    || !url.port || !/^\/reachflow_test_[a-f0-9]{24}$/.test(url.pathname)
    || !url.username || !url.password || url.search || url.hash) {
    throw new Error('Refusing database URL: requires isolated loopback reachflow_test database without query overrides');
  }
  return value;
}

export function createTestDatabase(): PrismaClient {
  const connectionString = assertTestDatabaseUrl(process.env.REACHFLOW_TEST_DATABASE_URL);
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export async function createWorkspaceFixture(db: PrismaClient) {
  const suffix = randomUUID();
  const workspace = await db.workspace.create({ data: { name: `Test ${suffix}`, slug: `test-${suffix}` } });
  const user = await db.user.create({ data: { email: `owner-${suffix}@example.invalid` } });
  const member = await db.workspaceMember.create({ data: { workspaceId: workspace.id, userId: user.id, role: 'OWNER' } });
  return { workspace, user, member };
}
