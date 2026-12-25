import 'server-only';
import type { BillingAccount, Prisma, PrismaClient } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import { AuthorizationError, isUuid, requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { catalog, quotaLock } from './usage';
import { cycles, parsePlan, PlanError, type Cycle, type Plan } from './catalog';
import { hosted, identifier, isSiteAdmin, object, stripe, verifiedPrice, type Transport } from './stripe';

type Tx = Prisma.TransactionClient;
type Data = Record<string,unknown>;
const terminal = ['canceled','incomplete_expired'];
const expired = (date:Date|null) => !date || date<=new Date();
function customer(account:BillingAccount) {
  return identifier(account.customerId,'cus');
}
function site() {
  const url=new URL('/app/billing',process.env.AUTH_URL);
  if (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))) throw new PlanError('Invalid billing return origin');
  return url.toString();
}

async function audit(tx:Tx,ctx:WorkspaceContext,action:string,id:string,metadata?:Prisma.InputJsonObject) {
  await tx.auditLog.create({data:{workspaceId:ctx.workspaceId,actorUserId:ctx.userId,actorMemberId:ctx.memberId,
    action:'billing.'+action,entityType:'Subscription',entityId:id,metadata}});
}

function subscriptionItem(sub:Data,workspaceId:string,customerId:string) {
  if (sub.livemode!==false || sub.customer!==customerId || object(sub.metadata).workspaceId!==workspaceId) throw new AuthorizationError();
  const items=object(sub.items);
  if (!Array.isArray(items.data) || items.data.length!==1 || items.has_more) throw new PlanError('Expected one subscription item');
  const item=object(items.data[0]);
  if (item.quantity!==1) throw new PlanError('Unsupported quantity');
  return item;
}

// Re-fetch the authoritative object under the workspace lock, never apply event snapshots in arrival order.
async function sync(tx:Tx,account:BillingAccount,subId:string,api:Transport) {
  const sub=object(await api('subscriptions/'+identifier(subId,'sub')));
  if (sub.id!==subId || (account.subscriptionId && account.subscriptionId!==subId)) throw new AuthorizationError();
  const item=subscriptionItem(sub,account.workspaceId,customer(account));
  const price=object(item.price);
  const id=identifier(price.id,'price');
  const status=sub.status;
  if (typeof status!=='string' || !['active','trialing','past_due','unpaid','incomplete','paused',...terminal].includes(status)) throw new PlanError('Unexpected status');
  const ended=terminal.includes(status);
  const periodEnd = new Date(Number(item.current_period_end)*1000);
  if (!ended && !Number.isFinite(periodEnd.getTime())) throw new PlanError('Missing subscription period');
  const plans=await catalog(tx);
  const matches=plans.slice(1).flatMap(plan=>cycles.filter(cycle=>process.env[`STRIPE_PRICE_${plan.key}_${cycle.toUpperCase()}`]===id).map(cycle=>({plan,cycle})));
  const matched=matches.length===1 ? matches[0] : null;
  const unchanged=account.subscriptionId===subId && account.priceId===id;
  if (!ended && !unchanged && (!matched || price.currency!=='usd' || price.unit_amount!==matched.plan[matched.cycle] ||
    object(price.recurring).interval!==(matched.cycle==='monthly'?'month':'year') || price.livemode!==false)) throw new PlanError('Unrecognised subscription price');
  const next = await tx.billingAccount.update({where:{workspaceId:account.workspaceId},data:{
    subscriptionId:ended?null:subId,checkoutId:null,checkoutUntil:null,
    status,priceId:ended?null:id,plan:ended?'FREE':unchanged?account.plan:matched!.plan.key,
    interval:ended?null:unchanged?account.interval:matched!.cycle,
    periodEnd:ended?null:periodEnd,cancelPending:!ended && !!(sub.cancel_at_period_end || sub.cancel_at),
    trialUsed:account.trialUsed || !!sub.trial_start || status==='trialing',
  }});
  return {account:next,itemId:identifier(item.id,'si'),pending:!!sub.pending_update};
}

async function refresh(tx:Tx,account:BillingAccount,api:Transport) {
  if (account.subscriptionId) return (await sync(tx,account,account.subscriptionId,api)).account;
  if (!account.checkoutId) return account;
  const session=object(await api('checkout/sessions/'+identifier(account.checkoutId,'cs')));
  if (session.id!==account.checkoutId || session.livemode!==false || session.customer!==customer(account) ||
      session.client_reference_id!==account.workspaceId || session.mode!=='subscription') throw new AuthorizationError();
  if (session.status==='complete') return (await sync(tx,account,identifier(session.subscription,'sub'),api)).account;
  if (session.status==='expired') return tx.billingAccount.update({where:{workspaceId:account.workspaceId},data:{checkoutId:null,checkoutUntil:null}});
  return account;
}

async function checkout(tx:Tx,account:BillingAccount,plan:Plan,cycle:Cycle,api:Transport) {
  const workspaceId=account.workspaceId;
  const price=await verifiedPrice(api,plan,cycle);
  let customerId=account.customerId;
  if (!customerId) {
    const created=object(await api('customers',{'metadata[workspaceId]':workspaceId},'customer-'+workspaceId));
    if (created.livemode!==false) throw new AuthorizationError();
    customerId=identifier(created.id,'cus');
  }
  if (account.checkoutId) {
    const old=object(await api('checkout/sessions/'+identifier(account.checkoutId,'cs')));
    if (old.customer!==customerId || old.livemode!==false || old.client_reference_id!==workspaceId || old.status!=='open' || object(old.metadata).price!==price)
      throw new PlanError('Refresh the current checkout or wait for its expiry');
    return hosted(old.url,'checkout.stripe.com');
  }
  const version=account.customerId ? account.updatedAt.getTime() : 'first';
  const session=object(await api('checkout/sessions',{
    mode:'subscription',customer:customerId,client_reference_id:workspaceId,
    'line_items[0][price]':price,'line_items[0][quantity]':'1',
    'metadata[price]':price,'subscription_data[metadata][workspaceId]':workspaceId,
    ...(!account.trialUsed && plan.trial ? {'subscription_data[trial_period_days]':String(plan.trial)}:{}),
    success_url:site()+'?result=success',cancel_url:site()+'?result=returned',
  },'checkout-'+workspaceId+'-'+version));
  if (session.livemode!==false || session.customer!==customerId || session.client_reference_id!==workspaceId) throw new AuthorizationError();
  await tx.billingAccount.update({where:{workspaceId},data:{customerId,checkoutId:identifier(session.id,'cs'),checkoutUntil:new Date(Number(session.expires_at)*1000)}});
  return hosted(session.url,'checkout.stripe.com');
}

export async function operate(ctx:WorkspaceContext,input:Data,db:PrismaClient=getDatabase(),api:Transport=stripe) {
  const {action,requestId}=input, workspaceId=ctx.workspaceId;
  const admin=action==='configure'||action==='suspend'||action==='restore';
  if (!isUuid(String(requestId)) || typeof requestId!=='string' || input.workspaceId!==workspaceId ||
      typeof action!=='string' || !['configure','suspend','restore','refresh','expire','select','cancel','resume','portal'].includes(action)) throw new AuthorizationError();
  return db.$transaction(async tx=>{
    await quotaLock(tx,'billing:'+workspaceId);
    await requirePermission(ctx,'billing:manage',tx);
    if (admin && !isSiteAdmin(ctx.userId)) throw new AuthorizationError();
    await tx.billingOperation.create({data:{id:requestId,workspaceId,action}});
    const prior=await tx.billingAccount.findUnique({where:{workspaceId}});
    if (input.version!==(prior?.updatedAt.toISOString() || '')) throw new PlanError('Billing has changed. Refresh the page first.');
    if (action==='configure') {
      const plan=parsePlan(input.config);
      await tx.billingPlan.upsert({where:{key:plan.key},create:{key:plan.key,config:plan},update:{config:plan}});
      await audit(tx,ctx,action,plan.key,{...plan});
      return {};
    }
    const account=prior ?? await tx.billingAccount.create({data:{workspaceId}});
    await audit(tx,ctx,action,workspaceId, action==='select' ? {target:String(input.plan),cycle:String(input.cycle)} : undefined);
    if (action==='suspend' || action==='restore') {
      await tx.billingAccount.update({where:{workspaceId},data:{suspended:action==='suspend'}});
      return {};
    }
    if (action==='expire') {
      if (account.subscriptionId || !account.checkoutId) throw new PlanError('No pending checkout');
      const sessionId=identifier(account.checkoutId,'cs');
      const session=object(await api('checkout/sessions/'+sessionId+'/expire',{},requestId));
      if (session.id!==sessionId || session.livemode!==false || session.customer!==customer(account) ||
          session.client_reference_id!==workspaceId || session.status!=='expired') throw new AuthorizationError();
      await tx.billingAccount.update({where:{workspaceId},data:{checkoutId:null,checkoutUntil:null}});
      return {};
    }
    if (action==='refresh') {
      await refresh(tx,account,api);
      return {};
    }
    if (action==='portal') {
      const portal=object(await api('billing_portal/sessions',{
        customer:customer(account),return_url:site(),'flow_data[type]':'payment_method_update',
        'flow_data[after_completion][type]':'redirect','flow_data[after_completion][redirect][return_url]':site(),
      },requestId));
      if (portal.livemode!==false || portal.customer!==customer(account)) throw new AuthorizationError();
      return {url:hosted(portal.url,'billing.stripe.com')};
    }
    if (account.suspended && action!=='cancel') throw new PlanError('Billing is suspended');
    const plan=(await catalog(tx)).find(p=>p.key===input.plan && p.key!=='FREE');
    const cycle=cycles.find(c=>c===input.cycle);
    if (plan && cycle && action==='select' && (input.amount!==plan[cycle] || input.trial!==plan.trial))
      throw new PlanError('Confirm the current price and trial before checkout');
    if (action==='select' && (!plan || !cycle)) throw new PlanError('Select a paid plan and interval');
    if (!account.subscriptionId && action==='select' && plan && cycle) return {url:await checkout(tx,account,plan,cycle,api)};
    const subscription=identifier(account.subscriptionId,'sub');
    const current=await sync(tx,account,subscription,api);
    if (!current.account.subscriptionId || current.pending) throw new PlanError('Refresh subscription status first');
    let fields:Record<string,string>;
    if (action==='select' && plan && cycle) {
      if (current.account.cancelPending || !['active','trialing'].includes(current.account.status) || expired(current.account.periodEnd))
        throw new PlanError('Resume or resolve payment before changing plans');
      const price=await verifiedPrice(api,plan,cycle);
      if (current.account.priceId===price) throw new PlanError('Plan already selected');
      fields={'items[0][id]':current.itemId,'items[0][price]':price,'items[0][quantity]':'1',
        proration_behavior:'always_invoice',payment_behavior:'error_if_incomplete'};
    } else {
      if ((action==='cancel')===current.account.cancelPending) throw new PlanError('Subscription already updated');
      fields={cancel_at_period_end:String(action==='cancel')};
    }
    await api('subscriptions/'+subscription,fields,requestId);
    await sync(tx,current.account,subscription,api);
    return {};
  },{timeout:35000});
}

export async function processEvent(input:unknown,db:PrismaClient=getDatabase(),api:Transport=stripe) {
  const event=object(input);
  const id=identifier(event.id,'evt');
  const type=event.type;
  if (event.livemode!==false || event.account || typeof type!=='string' || !Number.isSafeInteger(event.created)) throw new PlanError('Unexpected event');
  const checkoutEvent=['checkout.session.completed','checkout.session.expired','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed'].includes(type);
  const subscriptionEvent=type.startsWith('customer.subscription.');
  const invoiceEvent=['invoice.payment_failed','invoice.paid','invoice.payment_succeeded','invoice.payment_action_required','invoice.finalized','invoice.voided'].includes(type);
  if (!checkoutEvent && !subscriptionEvent && !invoiceEvent) return 'ignored';
  const data=object(object(event.data).object);
  if (data.livemode!==false) throw new PlanError('Non-test event');
  const customerId=identifier(data.customer,'cus');
  const initial=await db.billingAccount.findUnique({where:{customerId},select:{workspaceId:true}});
  if (!initial) return 'ignored';
  const workspaceId=initial.workspaceId;
  return db.$transaction(async tx=>{
    await quotaLock(tx,'billing:'+workspaceId);
    if (await tx.billingEvent.findUnique({where:{id}})) return 'duplicate';
    const account=await tx.billingAccount.findUniqueOrThrow({where:{workspaceId}});
    if (account.customerId!==customerId) throw new AuthorizationError();
    let current=account;
    if (account.subscriptionId) {
      if (!subscriptionEvent || data.id===account.subscriptionId) current=await refresh(tx,account,api);
    } else if (account.checkoutId) {
      current=await refresh(tx,account,api);
    } else if (subscriptionEvent && data.status!=='canceled') {
      // A webhook may race the checkout transaction. An unrelated subscription cannot claim a workspace.
      if (object(data.metadata).workspaceId!==workspaceId) return 'ignored';
    }
    await tx.billingEvent.create({data:{id,workspaceId,type,status:current.status,occurredAt:new Date(Number(event.created)*1000)}});
    await tx.auditLog.create({data:{workspaceId,action:'billing.'+type,entityType:'BillingEvent',entityId:id}});
    return 'processed';
  },{timeout:22000});
}

export async function invoices(account:BillingAccount|null,api:Transport=stripe){
  if (!account?.customerId) return [];
  const page=object(await api('invoices?customer='+customer(account)+'&limit=24'));
  if (!Array.isArray(page.data)) throw new PlanError('Invalid invoice list');
  return page.data.map(raw=>{
    const item=object(raw);
    if (item.livemode!==false || item.customer!==account.customerId || item.currency!=='usd') throw new AuthorizationError();
    return {id:identifier(item.id,'in'),number:String(item.number||'Draft'),date:new Date(Number(item.created)*1000).toISOString(),
      due:Number(item.amount_due),paid:Number(item.amount_paid),status:String(item.status||'draft'),
      url:item.hosted_invoice_url ? hosted(item.hosted_invoice_url,'invoice.stripe.com') : null};
  });
}
