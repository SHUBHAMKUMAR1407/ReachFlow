import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

export function assertTestDatabaseUrl(value: string | undefined): string {
  if (!value) throw new Error('REACHFLOW_TEST_DATABASE_URL is mandatory; run npm run test:db');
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

// Seed only eligible sender metadata for older delivery tests (no DNS/network).
export async function approvedFixture(db:PrismaClient,workspaceId:string,accountId:string){
  const account=await db.emailAccount.findFirstOrThrow({where:{workspaceId,id:accountId}});
  const domain=account.fromEmail.split('@')[1];
  if(!domain.endsWith('.invalid'))throw new Error('Test domain required');
  process.env.TENANT_EMAIL_HOST_ALLOWLIST='smtp.example.invalid';
  await db.sendingDomain.upsert({where:{workspaceId_name:{workspaceId,name:domain}},
    create:{workspaceId,name:domain,challenge:randomUUID(),selector:'offline',verifiedAt:new Date(),
      records:{ownership:true,dkim:true,spf:true,dmarc:true}},update:{}});
  await db.emailAccount.update({where:{id:accountId},data:{verifiedAt:new Date(),checkedAt:new Date(),checkCode:'OK'}});
}
