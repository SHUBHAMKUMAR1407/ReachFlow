import 'server-only';
import type { BillingAccount, Prisma } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import type { DatabaseSession } from '@/lib/database/authorization';
import { defaults, parsePlan, PlanError, type Tier, type Plan } from './catalog';

type Tx = Prisma.TransactionClient;
export async function catalog(db:DatabaseSession) {
  const config = await db.billingPlan.findMany();
  return defaults.map(base=>{
    const saved = config.find(row=>row.key===base.key);
    if (!saved) return base;
    const plan = parsePlan(saved.config);
    if (plan.key !== base.key) throw new PlanError('Invalid plan configuration');
    return plan;
  });
}

export function effective(account: BillingAccount | null, now = new Date()):Tier {
  if (account && !account.suspended && ['active','trialing'].includes(account.status) &&
      account.periodEnd && account.periodEnd > now && defaults.some(p=>p.key===account.plan)) return account.plan as Tier;
  return 'FREE';
}

export async function entitlement(db:DatabaseSession, workspaceId:string, now=new Date()) {
  const [account,plans] = await Promise.all([db.billingAccount.findUnique({where:{workspaceId}}),catalog(db)]);
  return plans.find(p=>p.key===effective(account,now))!;
}

export async function feature(db:DatabaseSession,workspaceId:string,key:keyof Plan['features']) {
  if (!(await entitlement(db,workspaceId)).features[key]) throw new PlanError('This feature requires a different workspace plan');
}

// Serialize quota-consuming operations across app replicas. Called within the mutation transaction.
export async function quotaLock(tx:Tx,key:string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'quota:'+key},0))::text`;
}

export function windowStart(now:Date) {
  return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
}

async function contactCounts(db:DatabaseSession,workspaceId:string,start:Date) {
  const [contacts,imports]=await Promise.all([
    db.contact.count({where:{workspaceId,archivedAt:null}}),
    db.contact.count({where:{workspaceId,createdAt:{gte:start}}}),
  ]);
  return {contacts,imports};
}
export async function contactBudget(tx:Tx, workspaceId:string) {
  await quotaLock(tx,workspaceId);
  const [plan,used] = await Promise.all([entitlement(tx,workspaceId),contactCounts(tx,workspaceId,windowStart(new Date()))]);
  return Math.min(plan.limits.contacts-used.contacts,plan.limits.imports-used.imports);
}

export function checkBudget(left:number) {
  if (left < 1) throw new PlanError('Contact allowance reached. Review workspace billing.');
}

async function seats(db:DatabaseSession,workspaceId:string,now:Date){
  const members = await db.workspaceMember.count({where:{workspaceId,deactivatedAt:null}});
  const invites = await db.workspaceInvitation.findMany({where:{workspaceId,expiresAt:{gt:now},acceptedAt:null,declinedAt:null,revokedAt:null},
    distinct:['email'], select:{email:true}});
  return {members,pending:invites.length};
}
export async function checkSeat(tx:Tx,workspaceId:string,reserve=false) {
  await quotaLock(tx,workspaceId);
  const [plan,used] = await Promise.all([entitlement(tx,workspaceId),seats(tx,workspaceId,new Date())]);
  if (used.members + (reserve ? used.pending : 0) >= plan.limits.members) throw new PlanError('Team seat limit reached');
}

async function owned(db:DatabaseSession,userId:string) {
  const workspaces = await db.workspaceMember.findMany({where:{userId,role:'OWNER',workspace:{deletedAt:null}},
    select:{workspace:{select:{billing:true}}}});
  const plans = await catalog(db);
  return {count:workspaces.length,limit:Math.max(plans[0].limits.workspaces,...workspaces.map(row=>
    plans.find(p=>p.key===effective(row.workspace.billing))!.limits.workspaces))};
}
export async function checkOwnership(tx:Tx,userId:string) {
  await quotaLock(tx,'owner:'+userId);
  const usage=await owned(tx,userId);
  if (usage.count>=usage.limit) throw new PlanError('Owned workspace limit reached');
}

export async function emailCount(db:DatabaseSession,workspaceId:string,start:Date) {
  const [result]=await db.$queryRaw<{count:number}[]>`SELECT count(DISTINCT "emailJobId")::int AS count
    FROM "DeliveryAttempt" WHERE "workspaceId"=${workspaceId}::uuid AND "providerCalledAt">=${start}`;
  return result.count;
}

// Under the existing per-workspace sender lock. The provider boundary is the usage ledger.
export async function emailAvailable(tx:Tx,workspaceId:string,now:Date,jobId?:string,workflow=false) {
  const plan = await entitlement(tx,workspaceId,now);
  if (workflow && !plan.features.workflows) return false;
  const start = windowStart(now);
  if (jobId && await tx.deliveryAttempt.findFirst({where:{workspaceId,emailJobId:jobId,providerCalledAt:{gte:start}},select:{id:true}})) return true;
  return await emailCount(tx,workspaceId,start)<plan.limits.emails;
}

export async function usage(db:DatabaseSession,workspaceId:string,now=new Date()) {
  const owner = await db.workspaceMember.findFirstOrThrow({where:{workspaceId,role:'OWNER'},select:{userId:true}});
  const start = windowStart(now);
  const [emails,contacts,team,spaces] = await Promise.all([emailCount(db,workspaceId,start),contactCounts(db,workspaceId,start),seats(db,workspaceId,now),owned(db,owner.userId)]);
  return {emails,...contacts,members:team.members+team.pending,workspaces:spaces.count,workspaceLimit:spaces.limit,pending:team.pending};
}

export async function history(workspaceId:string,db:DatabaseSession=getDatabase()){
  await feature(db,workspaceId,'history');
  return db.$queryRaw<{month:string;emails:number;contacts:number}[]>`
    WITH months AS (SELECT generate_series(date_trunc('month', now() AT TIME ZONE 'UTC')-interval '5 months',
      date_trunc('month', now() AT TIME ZONE 'UTC'),interval '1 month') AS start)
    SELECT to_char(start,'YYYY-MM') AS month,
      (SELECT count(DISTINCT "emailJobId")::int FROM "DeliveryAttempt" WHERE "workspaceId"=${workspaceId}::uuid
        AND "providerCalledAt">=start AT TIME ZONE 'UTC' AND "providerCalledAt"<(start+interval '1 month') AT TIME ZONE 'UTC') AS emails,
      (SELECT count(*)::int FROM "Contact" WHERE "workspaceId"=${workspaceId}::uuid
        AND "createdAt">=start AT TIME ZONE 'UTC' AND "createdAt"<(start+interval '1 month') AT TIME ZONE 'UTC') AS contacts
      FROM months ORDER BY start DESC`;
}
