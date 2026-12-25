import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { PlanError, type Plan, type Cycle } from './catalog';

export type Transport = (path:string, fields?:Record<string,string>, key?:string)=>Promise<unknown>;

export function priceId(plan:Plan,cycle:Cycle){
  const ref=process.env[`STRIPE_PRICE_${plan.key}_${cycle.toUpperCase()}`];
  if (!ref || !/^price_[A-Za-z0-9]+$/.test(ref)) throw new PlanError('The selected test price is unavailable');
  return ref;
}

export function configured(){
  return !!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_') && !!process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_');
}
export function object(value:unknown): Record<string,unknown>{
  if (!value || Array.isArray(value) || typeof value!=='object') throw new PlanError('Invalid Stripe object');
  return value as Record<string,unknown>;
}
export function identifier(value:unknown,prefix:string){
  if (typeof value!=='string' || !value.startsWith(prefix+'_') || !/^[a-z]+_[A-Za-z0-9_]{1,150}$/.test(value)) throw new PlanError('Invalid Stripe identifier');
  return value;
}

export const stripe:Transport = async (path,fields,key)=>{
  const token = process.env.STRIPE_SECRET_KEY;
  if (!token || !/^sk_test_[A-Za-z0-9]+$/.test(token)) throw new PlanError('Stripe test mode is unavailable');
  const result = await fetch('https://api.stripe.com/v1/'+path,{
    method:fields?'POST':'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6500),
    headers:{ Authorization:'Bearer '+token,'Stripe-Version':'2025-09-30.clover',
      ...(key?{'Idempotency-Key':key}:{}) },
    body:fields?new URLSearchParams(fields):undefined,
  });
  // Do not include Stripe errors, bearer URLs or customer objects in responses or logs.
  if (!result.ok) throw new PlanError('Stripe could not confirm this request. Check the payment method and refresh billing.');
  const data=object(await result.json());
  if (data.livemode!==false) throw new PlanError('Expected a test object');
  return data;
};

export function hosted(url:unknown,host:string) {
  if (typeof url!=='string' || new URL(url).origin!=='https://'+host) throw new PlanError('Invalid hosted destination');
  return url;
}
export async function verifiedPrice(api:Transport,plan:Plan,cycle:Cycle) {
  const id=priceId(plan,cycle);
  const price=object(await api('prices/'+id));
  const recurring=object(price.recurring);
  if (price.livemode!==false || price.id!==id || !price.active || price.currency!=='usd' || price.unit_amount!==plan[cycle] ||
      recurring.interval!==(cycle==='monthly'?'month':'year') || recurring.interval_count!==1 || recurring.usage_type!=='licensed' ||
      price.billing_scheme!=='per_unit' || price.transform_quantity) throw new PlanError('The test price does not match this plan');
  return id;
}

export function verifySignature(raw:Buffer, header:string|null, secret=process.env.STRIPE_WEBHOOK_SECRET, now=Date.now()) {
  if (!secret?.startsWith('whsec_') || !header || header.length>4096) return false;
  const fields=header.split(',').map(item=>item.trim());
  const stamp=fields.find(item=>item.startsWith('t='))?.slice(2);
  if (!stamp || !/^\d{10}$/.test(stamp) || Math.abs(now/1000-Number(stamp))>300) return false;
  const expected=createHmac('sha256',secret).update(stamp+'.').update(raw).digest();
  return fields.some(field=>/^v1=[a-f0-9]{64}$/i.test(field) && timingSafeEqual(Buffer.from(field.slice(3),'hex'),expected));
}

export function isSiteAdmin(userId:string){
  return !!process.env.BILLING_ADMIN_USER_ID && process.env.BILLING_ADMIN_USER_ID===userId;
}
