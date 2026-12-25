'use client';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, CreditCard, RefreshCw, X } from 'lucide-react';
import { Plans } from '../../pricing/Plans';
import { limits, labels, features, usd, type Cycle, type Plan } from '@/lib/billing/catalog';
import type { billingDashboard } from '@/lib/billing/dashboard';

type View=Awaited<ReturnType<typeof billingDashboard>>;
type Action = {action:string;title:string;detail:string;plan?:string;cycle?:Cycle;amount?:number;trial?:number;config?:Plan};
const format=(value:number)=>value.toLocaleString('en-US');
const shortDate=(value:string)=>value.slice(0,10);

export function Billing({data:d,initial,selected,returned}:{data:View;initial:Cycle;selected?:string;returned:boolean}) {
  const [task,setTask]=useState<Action>();
  const [tier,setTier]=useState(d.plan.key);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [working,setWorking]=useState(false);
  const [refreshing,transition]=useTransition();
  const dialog=useRef<HTMLDialogElement>(null);
  const router=useRouter();
  const config=d.plans.find(p=>p.key===tier)!;
  const limitsNow={...d.plan.limits,workspaces:d.counts.workspaceLimit};
  const warnings=limits.filter(k=>d.counts[k]>=limitsNow[k]*0.8);
  const busy=working || refreshing;

  function confirm(task:Action) {
    setError('');setMessage('');setTask(task);dialog.current?.showModal();
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (!task || busy) return;
    const form=event.currentTarget;
    const password=String(new FormData(form).get('password')||'');
    setWorking(true);setError('');
    try {
      const response=await fetch('/api/billing',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({action:task.action,requestId:crypto.randomUUID(),workspaceId:d.workspaceId,version:d.version,
          plan:task.plan,cycle:task.cycle,amount:task.amount,trial:task.trial,config:task.config,password})});
      const result=await response.json();
      if (!response.ok) return setError(result.error || 'Update unavailable. Refresh billing.');
      if (result.url) {window.location.assign(result.url);return;}
      dialog.current?.close();
      setMessage(task.action==='refresh'?'Stripe status refreshed.':'Billing updated.');
      transition(()=>router.refresh());
    } catch {setError('Connection interrupted. Refresh billing before retrying.');}
    finally {setWorking(false);}
  }

  function configure(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const next={...config,monthly:Number(values.get('monthly')),annual:Number(values.get('annual')),trial:Number(values.get('trial')),
      limits:{...config.limits},features:{...config.features}};
    for (const k of limits) next.limits[k]=Number(values.get(k));
    for (const k of features) next.features[k]=values.has(k);
    confirm({action:'configure',title:'Change '+config.name+' for all workspaces?',detail:'Limits and features will apply immediately. Price changes require matching test prices. Existing Stripe agreements retain their price.',config:next});
  }

  function choose(plan:Plan,cycle:Cycle) {
    const current=plan.key===d.tier && (plan.key==='FREE' || cycle===d.cycle);
    const ready=d.ready && d.prices.includes(plan.key+'-'+cycle);
    const disabled=busy || !d.manager || current || !ready || d.suspended || plan.key==='FREE' || d.cancelPending;
    const label=current?'Current plan':plan.key==='FREE'?'Cancel to switch':!d.manager?'Owner access':!ready?'Setup required':
      d.checkingOut?'Reopen selected price':d.subscribed?'Change plan':'Start checkout';
    return <button disabled={disabled} type="button" onClick={()=>confirm({action:'select',plan:plan.key,cycle,amount:plan[cycle],trial:plan.trial,title:plan.name+' · '+usd(plan[cycle])+' / '+(cycle==='annual'?'year':'month'),
      detail:d.subscribed?'Stripe will apply the new price now and invoice the prorated difference. Existing audiences and team members are retained.':'Continue to Stripe Checkout with a test payment method.'})}>{label}</button>;
  }

  return <div className="rf-bill" aria-busy={busy}>
    <div className="rf-bill-title"><div><h1>Plan and billing</h1><p>Subscription, usage and invoices for this workspace.</p></div>
      {d.manager && d.hasCustomer && <button className="rf-dash-button" disabled={!d.ready || busy} onClick={()=>confirm({action:'portal',title:'Manage payment method',detail:'Open the Stripe test portal to update the card on file.'})}><CreditCard size={16}/>Payment method</button>}</div>
    {message && <div className="rf-bill-note" role="status">{message}</div>}
    {!d.manager && <p>Only the workspace owner can make subscription changes.</p>}
    {!d.ready && <div className="rf-bill-note">Stripe test billing needs server configuration. Usage tracking is active.</div>}
    {(returned || d.checkingOut) && <div role="status" className="rf-bill-note">Checkout status comes from Stripe. Refresh status if your plan has not updated.</div>}
    {d.suspended && <div role="alert" className="rf-bill-note">A platform administrator suspended paid access. Subscription renewals are separate.</div>}
    {d.subscribed && d.tier!==d.plan.key && !d.suspended && <div role="alert" className="rf-bill-note">Paid access is on hold. Check payment details and refresh the subscription.</div>}
    <section className="rf-bill-current">
      <div><small>Current plan</small><h2>{d.plan.name}</h2><span>{d.suspended?'Suspended':d.status.replaceAll('_',' ')} {d.cycle && ' · '+d.cycle}</span></div>
      <div><small>{d.cancelPending?'Access ends':d.status==='trialing'?'Trial ends':d.periodEnd?'Current period ends':'Next renewal'}</small>
        <strong>{d.periodEnd?shortDate(d.periodEnd):'No renewal'}</strong><p>{d.cancelPending?'Returns to Free':d.subscribed?'Automatic renewal':'No recurring charge'}</p></div>
      <div className="rf-bill-buttons"><a href="#plans">View plans</a>
        {d.manager && d.hasCustomer && <button disabled={!d.ready||busy} onClick={()=>confirm({action:'refresh',title:'Refresh Stripe status',detail:'Check the latest subscription and checkout status.'})}><RefreshCw size={14}/> Refresh status</button>}
        {d.manager && d.checkingOut && <button disabled={!d.ready||busy} onClick={()=>confirm({action:'expire',title:'Close pending checkout?',detail:'The previous Stripe link will expire. You can select another plan afterwards.'})}>Close checkout</button>}
        {d.manager && d.subscribed && <button disabled={!d.ready||busy} onClick={()=>confirm({action:d.cancelPending?'resume':'cancel',title:d.cancelPending?'Resume renewal?':'Cancel at the end of this period?',detail:d.cancelPending?'Automatic renewal will restart.':'Access continues through the paid period. Free limits apply after cancellation.'})}>{d.cancelPending?'Resume renewal':'Cancel subscription'}</button>}
      </div>
    </section>
    <section className="rf-bill-panel"><h2>Usage and allowances</h2><p>Monthly counts reset on the first day of each month at 00:00 UTC.</p>
      {!!warnings.length && <p role="status" className="rf-bill-note">{warnings.map(k=>labels[k]+(d.counts[k]>=limitsNow[k]?' at limit':' above 80%')).join(' · ')}</p>}
      <div className="rf-usage">{limits.map(k=>{
        const used=d.counts[k],cap=limitsNow[k];
        return <div key={k}><label htmlFor={k}>{labels[k]}<b>{format(used)} / {format(cap)}</b></label>
          <progress className={used>=cap*.8?'warn':''} id={k} value={Math.min(used,cap)} max={cap}/>
          <small>{used>cap?format(used-cap)+' over limit':format(cap-used)+' available'}{k==='members' && !!d.counts.pending && ' · '+d.counts.pending+' invitations'}</small>
        </div>;
      })}</div>
      <p>Emails count once per job at provider admission. Seats include pending invitations. The highest active plan you own sets your workspace allowance.</p>
      {!!d.months.length && <details><summary>Six-month usage history</summary><table><thead><tr><th>UTC month</th><th>Emails</th><th>New contacts</th></tr></thead>
        <tbody>{d.months.map(row=><tr key={row.month}><td>{row.month}</td><td>{format(row.emails)}</td><td>{format(row.contacts)}</td></tr>)}</tbody></table></details>}
    </section>
    <section id="plans"><h2>Available plans</h2>
      {selected && d.plans.some(p=>p.key===selected) && <p>Selected from pricing · {d.plans.find(p=>p.key===selected)?.name}. Confirm below to continue.</p>}
      <Plans plans={d.plans} initial={initial} choose={choose}/>
    </section>
    <section className="rf-bill-panel"><h2>Invoices and payments</h2>
      {d.unavailable?<p role="alert">Invoice history is temporarily unavailable. Refresh to retry.</p>:!d.bills.length?<p>Your first Stripe test invoice will appear here.</p>:
        <div className="rf-bill-scroll"><table><caption>Latest 24 Stripe invoices · USD</caption><thead><tr>{['Invoice','Issued','Due','Paid','Status','Receipt'].map(k=><th key={k}>{k}</th>)}</tr></thead>
        <tbody>{d.bills.map(b=><tr key={b.id}><th>{b.number}</th><td>{shortDate(b.date)}</td><td>{usd(b.due)}</td><td>{usd(b.paid)}</td><td>{b.status}</td>
          <td>{b.url && d.manager?<a href={b.url} rel="noreferrer" target="_blank">Open invoice <ArrowUpRight size={13}/></a>:'—'}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="rf-bill-panel"><h2>Billing activity</h2>
      {!d.actions.length && <p>Billing events will appear here.</p>}
      {d.actions.map((a,i)=><div key={i} className="rf-bill-row"><span>{a.action.slice(8).replaceAll('.',' ')}</span><time>{a.createdAt.toISOString().slice(0,16).replace('T',' ')} UTC</time></div>)}
      {!!d.events.length && <details><summary>Stripe event log</summary>{d.events.map((e,i)=><div key={i} className="rf-bill-row">{e.type} · {e.status}<time>{e.receivedAt.toISOString().slice(0,16)} UTC</time></div>)}</details>}
    </section>
    {d.admin && <section className="rf-bill-panel"><h2>Platform administration</h2>
      <p>Prices and entitlements apply across workspaces. Access controls apply to the selected workspace.</p>
      <button className="rf-dash-button" disabled={busy} onClick={()=>confirm({action:d.suspended?'restore':'suspend',title:d.suspended?'Restore paid access?':'Suspend paid access?',detail:'This changes local entitlements. Manage renewals separately.'})}>{d.suspended?'Restore access':'Suspend access'}</button>
      <details><summary>Subscription overview across workspaces</summary>
        <table><thead><tr><th>Plan</th><th>Status</th><th>Workspaces</th></tr></thead>
          <tbody>{d.summary.map((row,index)=><tr key={index}><td>{row.plan}</td><td>{row.status}{row.suspended?' ? access suspended':''}</td><td>{format(row.total)}</td></tr>)}</tbody></table>
      </details>
      <details><summary>Configure plans</summary><label>Tier<select value={tier} onChange={e=>setTier(e.target.value as Plan['key'])}>{d.plans.map(p=><option key={p.key} value={p.key}>{p.name}</option>)}</select></label>
        <form key={tier} onSubmit={configure} className="rf-usage">
          {tier!=='FREE' && (['monthly','annual','trial'] as const).map(k=><label key={k}>{k==='trial'?'Trial days':k+' USD cents'}<input type="number" name={k} required min={k==='trial'?0:50} max={k==='trial'?90:99999999} defaultValue={config[k]}/></label>)}
          {limits.map(k=><label key={k}>{labels[k]}<input type="number" key={k} name={k} defaultValue={config.limits[k]} min={1} max={100000000} required/></label>)}
          {features.map(k=><label key={k}><input type="checkbox" name={k} defaultChecked={config.features[k]}/> {labels[k]}</label>)}
          <button className="rf-dash-button" disabled={busy}>Review global changes</button>
        </form>
      </details>
    </section>}
    <dialog ref={dialog} aria-labelledby="billing-confirm" onClose={()=>setTask(undefined)} onCancel={event=>{if(working)event.preventDefault();}}>
      {task && <form onSubmit={submit}><button type="button" disabled={working} aria-label="Close" onClick={()=>dialog.current?.close()}><X size={20}/></button>
        <h2 id="billing-confirm">{task.title}</h2><p>{task.detail}</p>
        <label>Current password<input type="password" name="password" maxLength={128} autoComplete="current-password"/></label>
        <p>For sign-in through Google only, sign in within the last 15 minutes.</p>
        {error && <p role="alert">{error}</p>}
        <button className="rf-dash-button" type="submit" disabled={working}>{working?'Confirming…':'Confirm in test mode'}</button>
      </form>}
    </dialog>
  </div>;
}
