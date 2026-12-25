import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { catalog, effective, history, usage } from './usage';
import { configured, isSiteAdmin, priceId } from './stripe';
import { invoices } from './service';
import { cycles } from './catalog';

export async function billingDashboard(ctx:WorkspaceContext,db=getDatabase()) {
  const workspaceId=ctx.workspaceId;
  const snapshot=await db.$transaction(async tx=>{
    const role=await requirePermission(ctx,'billing:read',tx);
    const account=await tx.billingAccount.findUnique({where:{workspaceId}});
    const plans=await catalog(tx);
    const plan=plans.find(p=>p.key===effective(account))!;
    const counts=await usage(tx,workspaceId);
    const months=plan.features.history?await history(workspaceId,tx):[];
    const events=await tx.billingEvent.findMany({where:{workspaceId},orderBy:{receivedAt:'desc'},take:30,select:{type:true,status:true,receivedAt:true}});
    const actions=await tx.auditLog.findMany({where:{workspaceId,action:{startsWith:'billing.'}},orderBy:{createdAt:'desc'},take:30,select:{action:true,createdAt:true}});
    const prices=plans.flatMap(p=>cycles.flatMap(c=>{
      try { priceId(p,c); return [p.key+'-'+c]; } catch { return []; }
    }));
    const manager=role==='OWNER';
    const admin=manager && isSiteAdmin(ctx.userId);
    // Platform totals carry only tier, status and counts. Never send other tenants' identifiers.
    const summary = admin ? await tx.billingAccount.groupBy({
      by:['plan','status','suspended'],where:{workspace:{deletedAt:null}},_count:{_all:true}
    }) : [];
    if (admin) {
      const free=await tx.workspace.count({where:{deletedAt:null,billing:null}});
      if (free) summary.push({plan:'FREE',status:'free',suspended:false,_count:{_all:free}});
    }
    return {account,workspaceId,plans,plan,counts,months,events,actions,prices,manager,admin,summary:summary.map(item=>({plan:item.plan,status:item.status,suspended:item.suspended,total:item._count._all}))};
  },{isolationLevel:'RepeatableRead'});
  const {account,...safe}=snapshot;
  let unavailable=false;
  const bills=await invoices(account).catch(()=>{unavailable=true;return [];});
  await requirePermission(ctx,'billing:read',db);
  return {...safe,ready:configured(),unavailable,bills,version:account?.updatedAt.toISOString()||'',
    hasCustomer:!!account?.customerId,subscribed:!!account?.subscriptionId,checkingOut:!!account?.checkoutId,
    suspended:!!account?.suspended,status:account?.status||'free',tier:account?.plan||'FREE',cycle:account?.interval,
    cancelPending:!!account?.cancelPending,periodEnd:account?.periodEnd?.toISOString(),trialUsed:!!account?.trialUsed};
}
