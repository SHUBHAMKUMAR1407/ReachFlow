import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createHmac, randomUUID } from 'node:crypto';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { AuthorizationError, requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { operate, processEvent, invoices } from '../../src/lib/billing/service';
import { type Transport, verifySignature } from '../../src/lib/billing/stripe';
import { defaults, parsePlan } from '../../src/lib/billing/catalog';
import { billingDashboard } from '../../src/lib/billing/dashboard';
import { checkSeat, contactBudget, checkBudget, entitlement, feature, usage, effective } from '../../src/lib/billing/usage';
import { createWorkspace, deleteWorkspace, inviteMember } from '../../src/lib/auth/workspaces';

const db=createTestDatabase();
after(()=>db.$disconnect());
process.env.AUTH_URL='http://127.0.0.1:3000';
process.env.STRIPE_PRICE_STARTER_MONTHLY='price_starter';
process.env.STRIPE_PRICE_BUSINESS_ANNUAL='price_business';

async function setup(){
  const f=await createWorkspaceFixture(db);
  const workspaceId=f.workspace.id;
  await db.user.update({where:{id:f.user.id},data:{emailVerified:true}});
  const ctx=await requireWorkspaceMembership(f.user.id,workspaceId,'billing:read',db);
  const account=()=>db.billingAccount.findUnique({where:{workspaceId}});
  const command=async(action:string,body:Record<string,unknown>={})=>({workspaceId,requestId:randomUUID(),action,
    version:(await account())?.updatedAt.toISOString()||'',amount:body.plan==='STARTER'?defaults[1].monthly:defaults[3].annual,
    trial:body.plan==='STARTER'?defaults[1].trial:defaults[3].trial,...body});
  return {...f,ctx,account,command,workspaceId};
}

test('signature verification checks exact bytes, timestamp, rotated signatures and test event mode', async()=>{
  const raw=Buffer.from('{"id":"evt_1","description":"hello"}');
  const secret='whsec_synthetic', time=1739000000;
  const signature=createHmac('sha256',secret).update(time+'.').update(raw).digest('hex');
  const header='t='+time+',v1='+'0'.repeat(64)+',v1='+signature;
  assert.ok(verifySignature(raw,header,secret,time*1000));
  assert.equal(verifySignature(Buffer.concat([raw,Buffer.from(' ')]),header,secret,time*1000),false);
  assert.equal(verifySignature(raw,header,secret,(time+301)*1000),false);
  assert.equal(verifySignature(raw,header,'whsec_wrong',time*1000),false);
  assert.equal(verifySignature(raw,null,secret,time*1000),false);
  await assert.rejects(processEvent({id:'evt_live',type:'invoice.paid',livemode:true,created:time},db));
});

test('offline Stripe checkout, renewal, change, portal, failed payment, recovery, cancellation and delayed duplicate events',async()=>{
  const {ctx,workspaceId,command,account}=await setup();
  const other=await setup();
  const customer='cus_'+randomUUID().replaceAll('-','');
  const price=(business:boolean)=>({id:business?'price_business':'price_starter',active:true,livemode:false,
    currency:'usd',unit_amount:business?defaults[3].annual:defaults[1].monthly,
    recurring:{interval:business?'year':'month',usage_type:'licensed',interval_count:1},billing_scheme:'per_unit'});
  const item={id:'si_item',price:price(false),quantity:1,current_period_end:Math.floor(Date.now()/1000)+86400};
  const sub={id:'sub_synthetic',customer,livemode:false,metadata:{workspaceId},items:{data:[item]},status:'trialing',cancel_at_period_end:false};
  const checkout={id:'cs_fixture',client_reference_id:workspaceId,mode:'subscription',subscription:sub.id,customer,livemode:false,status:'open',
    expires_at:item.current_period_end,url:'https://checkout.stripe.com/c/pay/test',metadata:{price:'price_starter'}};
  let checkouts=0;
  const offline:Transport=async (path,fields,key)=>{
    if (fields) assert.ok(key);
    if (path==='customers') return {id:customer,livemode:false};
    if (path.startsWith('prices/')) return price(path.endsWith('business'));
    if (path==='checkout/sessions') {
      checkouts++;
      assert.equal(fields?.['line_items[0][price]'],'price_starter');
      assert.equal(fields?.['subscription_data[metadata][workspaceId]'],workspaceId);
      assert.equal(fields?.['subscription_data[trial_period_days]'],'7');
      return checkout;
    }
    if (path==='checkout/sessions/cs_fixture') return checkout;
    if (path==='checkout/sessions/cs_fixture/expire') return {...checkout,status:'expired'};
    if (path==='billing_portal/sessions') return {url:'https://billing.stripe.com/p/test',customer,livemode:false};
    if (path==='subscriptions/'+sub.id) {
      if (fields?.['items[0][price]']) item.price=price(fields['items[0][price]']==='price_business');
      if (fields?.cancel_at_period_end) sub.cancel_at_period_end=fields.cancel_at_period_end==='true';
      return sub;
    }
    throw new Error('Unexpected request');
  };
  const select=await command('select',{plan:'STARTER',cycle:'monthly'});
  await assert.rejects(operate(other.ctx,select,db,offline));
  await assert.rejects(operate(ctx,{...select,amount:1},db,offline));
  const contenders=await Promise.allSettled([operate(ctx,select,db,offline),operate(ctx,select,db,offline)]);
  assert.equal(contenders.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(checkouts,1);
  assert.equal(effective(await account()),'FREE');
  assert.equal((await operate(ctx,await command('select',{plan:'STARTER',cycle:'monthly'}),db,offline)).url,checkout.url);
  assert.equal(checkouts,1);
  await assert.rejects(deleteWorkspace(ctx,'wrong',db),/checkout/);
  await operate(ctx,await command('expire'),db,offline);
  assert.equal((await account())!.checkoutId,null);
  await operate(ctx,await command('select',{plan:'STARTER',cycle:'monthly'}),db,offline);
  const event=(type:string)=>({id:'evt_'+randomUUID().replaceAll('-',''),type,created:Math.floor(Date.now()/1000),livemode:false,data:{object:{...sub}}});
  checkout.status='complete';
  const first=event('checkout.session.completed');
  assert.equal(await processEvent(first,db,offline),'processed');
  assert.equal(await processEvent(first,db,offline),'duplicate');
  assert.equal(effective(await account()),'STARTER');
  assert.equal((await account())!.trialUsed,true);
  const early=event('invoice.paid');
  sub.status='past_due';
  await processEvent(event('invoice.payment_failed'),db,offline);
  await processEvent(early,db,offline);
  assert.equal(effective(await account()),'FREE');
  sub.status='active';
  item.current_period_end+=86400*30;
  const renewed=event('invoice.paid');
  await assert.rejects(processEvent(renewed,db,async()=>{throw new Error('offline');}));
  assert.equal(await db.billingEvent.count({where:{id:renewed.id}}),0);
  await processEvent(renewed,db,offline);
  assert.equal((await account())!.periodEnd!.getTime(),item.current_period_end*1000);
  await operate(ctx,await command('select',{plan:'BUSINESS',cycle:'annual'}),db,offline);
  assert.equal(effective(await account()),'BUSINESS');
  assert.equal((await billingDashboard(ctx,db)).months.length,6);
  await operate(ctx,await command('select',{plan:'STARTER',cycle:'monthly'}),db,offline);
  assert.equal(effective(await account()),'STARTER');
  assert.match((await operate(ctx,await command('portal'),db,offline)).url!,/billing.stripe.com/);
  await operate(ctx,await command('cancel'),db,offline);
  assert.equal((await account())!.cancelPending,true);
  await operate(ctx,await command('resume'),db,offline);
  assert.equal((await account())!.cancelPending,false);
  sub.status='canceled';
  await processEvent(event('customer.subscription.deleted'),db,offline);
  assert.equal(effective(await account()),'FREE');
  assert.equal(await other.account(),null);
  const invoice={customer,id:'in_test',amount_due:1900,amount_paid:0,created:1700000000,livemode:false,currency:'usd',status:'open'};
  assert.equal((await invoices(await account(),async()=>({data:[invoice]})))[0].paid,0);
  await assert.rejects(invoices(await account(),async()=>({data:[{...invoice,customer:'cus_foreign'}]})));
});

test('role changes, owner-only billing, administrator configuration, UTC quotas and tenant separation',async()=>{
  const a=await setup(),b=await setup();
  const {ctx,workspaceId,command}=a;
  const free=defaults[0];
  assert.throws(()=>parsePlan({...free,limits:{...free.limits,members:0}}));
  await assert.rejects(operate(ctx,await command('suspend'),db),AuthorizationError);
  process.env.BILLING_ADMIN_USER_ID=a.user.id;
  await operate(ctx,await command('suspend'),db);
  assert.equal((await a.account())!.suspended,true);
  const stats=await billingDashboard(ctx,db);
  assert.ok(stats.summary.some(entry=>entry.suspended && entry.total>0));
  await operate(ctx,await command('restore'),db);
  const pro={...defaults[2],trial:17};
  await operate(ctx,await command('configure',{config:pro}),db);
  await db.billingAccount.update({where:{workspaceId},data:{status:'active',plan:pro.key,periodEnd:new Date(Date.now()+60000)}});
  assert.equal((await entitlement(db,workspaceId)).trial,17);
  assert.equal(effective(await a.account(),new Date(Date.now()+120000)),'FREE');
  await db.billingPlan.delete({where:{key:pro.key}});
  await db.workspaceMember.create({data:{workspaceId,userId:b.user.id,role:'OWNER'}});
  await db.workspaceMember.update({where:{id:a.member.id},data:{role:'ADMIN'}});
  assert.deepEqual((await billingDashboard(ctx,db)).summary,[]);
  await assert.rejects(operate(ctx,await command('cancel'),db),AuthorizationError);
  await db.workspaceMember.update({where:{id:a.member.id},data:{role:'VIEWER'}});
  await assert.rejects(billingDashboard(ctx,db),AuthorizationError);
  await assert.rejects(feature(db,b.workspaceId,'history'));
  await db.workspaceMember.deleteMany({where:{workspaceId,userId:b.user.id}});
  await db.workspaceMember.update({where:{id:a.member.id},data:{role:'OWNER'}});
  await createWorkspace(b.user.id,'Second',db);
  await assert.rejects(createWorkspace(b.user.id,'Third',db));
  await inviteMember(b.ctx,'first@example.invalid','VIEWER',async()=>{},db);
  await inviteMember(b.ctx,'second@example.invalid','VIEWER',async()=>{},db);
  await assert.rejects(inviteMember(b.ctx,'third@example.invalid','VIEWER',async()=>{},db));
  assert.equal((await usage(db,b.workspaceId)).members,3);
  await db.$transaction(tx=>checkSeat(tx,b.workspaceId));
  await db.contact.createMany({data:Array.from({length:free.limits.contacts},(_,i)=>({
    workspaceId:b.workspaceId,email:i+'@example.invalid',normalizedEmail:i+'@example.invalid',
  }))});
  await assert.rejects(db.$transaction(async tx=>checkBudget(await contactBudget(tx,b.workspaceId))));
  await db.contact.updateMany({where:{workspaceId:b.workspaceId},data:{archivedAt:new Date()}});
  assert.equal((await usage(db,b.workspaceId)).contacts,0);
  assert.equal((await usage(db,b.workspaceId)).imports,free.limits.imports);
  assert.equal((await usage(db,a.workspaceId)).imports,0);
});
