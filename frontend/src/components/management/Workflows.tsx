'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Activity, ArrowDown, ArrowUp, Clock3, Copy, GitBranch, Mail, Plus, Trash2, Users, Workflow } from 'lucide-react';
import type { Plan, Step } from '@/lib/management/flow';
import type { PageData } from '@/data/api';
import { PageHeader } from '@/components/dashboard/Shared';
import { TemplatePicker } from './TemplateBrowser';
import { EmailPreview } from './EmailPreview';
import './workflows.css';

const secondary='rf-dash-button rf-dash-button-secondary';
const base='/app/automation';
type WorkflowDashboard = PageData['workflows'];
type Detail=NonNullable<WorkflowDashboard['detail']>;
const zones=['UTC',...Intl.supportedValuesOf('timeZone')];
const display=(date:string|null)=>date?new Date(date).toISOString().slice(0,16).replace('T',' ')+' UTC':'';
function Badge({status}:{status:string}) {
  return <span className={'rf-dash-status rf-dash-status-'+status.toLowerCase()}>{status==='RUNNING'?'Active':status[0]+status.slice(1).toLowerCase()}</span>;
}

export function Workflows({data}:{data:WorkflowDashboard}) {
  const {detail,list,page,total}=data;
  if (detail) return <Builder detail={detail}/>;
  return <>
    <PageHeader title="Automation" description="Send a sequence to opted-in contacts and adapt follow-ups to their activity.">
      {data.editable && <Link className="rf-dash-button" href={base+'?flow=new'}><Plus size={16}/>New workflow</Link>}
    </PageHeader>
    <nav className="rf-manage-tabs" aria-label="Automation sections">
      <Link aria-current="page" href={base}>Workflows ({total})</Link>
      {data.editable && <Link href={base+'?view=rules'}>Campaign follow-ups</Link>}
    </nav>
    <section className="rf-dash-panel">
      <div className="rf-dash-panel-heading"><h2>Workflows</h2><Link className="rf-dash-text-link" href={base}>Refresh</Link></div>
      {list.length?<div className="rf-dash-table-scroll"><table>
        <thead><tr><th>Name</th><th>Status</th><th>Contacts</th><th>Emails</th><th>Start</th><th>24h limit</th><th>Actions</th></tr></thead>
        <tbody>{list.map(row=><tr key={row.id}>
          <th>{data.editable ? <Link className="rf-dash-text-link" href={base+'?flow='+row.id}>{row.name}</Link> : row.name}</th>
          <td><Badge status={row.status}/></td><td>{row._count.recipients}</td><td>{row._count.followUpRules}</td>
          <td>{row.start.replace('T',' ')||'On activation'} {row.start && row.timeZone}</td><td>{row.dailyLimit}</td>
          <td>{data.editable ? <Link className="rf-dash-text-link" href={base+'?flow='+row.id}>{row.status==='DRAFT'?'Edit draft':'View runs'}</Link> : 'Read only'}</td>
        </tr>)}</tbody>
      </table></div>:<div className="rf-dash-empty"><span><Workflow/></span><h2>Build your first workflow</h2>
        <p>Start with an email, add a wait and choose who should receive a reminder.</p>
        {data.editable && <Link className="rf-dash-button" href={base+'?flow=new'}>Create workflow</Link>}</div>}
      {total>20 && <nav className="rf-dash-pagination">Page {page}<div>
        {page>1 && <Link href={base+'?page='+(page-1)}>Previous</Link>}
        {page*20<total && <Link href={base+'?page='+(page+1)}>Next</Link>}
      </div></nav>}
    </section>
  </>;
}

function Builder({detail}:{detail:Detail}) {
  const router=useRouter();
  const {accounts,contacts,status,runs}=detail;
  const editable=status==='DRAFT', active=status==='RUNNING', paused=status==='PAUSED';
  const [plan,setPlan]=useState<Plan>(detail.plan);
  const [dirty,setDirty]=useState(!plan.id);
  const [consent,setConsent]=useState(false);
  const [filter,setFilter]=useState('');
  const [failure,setFailure]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [refreshing,refresh]=useTransition();
  const locked=busy||refreshing;
  function change(patch:Partial<Plan>) {
    setPlan({...plan,...patch});
    setDirty(true);
    setConsent(false);
    setNotice('');
  }
  function replace(index:number,value:Step) {
    const steps=plan.steps.slice();
    steps[index]=value;
    change({steps});
  }
  function move(index:number,to:number) {
    const steps=plan.steps.slice();
    steps.splice(to,0,...steps.splice(index,1));
    change({steps});
  }
  async function perform(action:string,recipientId?:string) {
    const duplicate=action==='copy';
    const sending=action==='activate'||action==='resume';
    if (sending && !window.confirm('Enable live delivery for '+plan.contactIds.length+' contacts? Due emails can be sent on the next worker run.')) return;
    if (action==='cancel' && !window.confirm('Permanently cancel pending steps? In-flight emails may still arrive.')) return;
    if (action==='withdraw' && !window.confirm('Withdraw consent for this workflow? In-flight emails may still arrive.')) return;
    setBusy(true); setFailure(''); setNotice('');
    try {
      const payload=duplicate ? {...plan,id:undefined,revision:undefined,name:plan.name.slice(0,140)+' (copy)',contactIds:[],start:''}:plan;
      const response=await fetch('/api/manage/automation',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...payload,workflow:true,action:duplicate?'save':action,recipientId,consent,
          confirm:sending?'SEND':action==='cancel'?'CANCEL':undefined})});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error||'Action failed. Refresh and try again.');
      setNotice(action==='save'?'Draft saved':'Workflow updated');
      setDirty(false);
      setConsent(false);
      refresh(()=>{
        if (result.id!==plan.id) router.replace(base+'?flow='+result.id);
        router.refresh();
      });
    } catch (error) {
      setFailure(error instanceof Error?error.message:'Unable to save. Try again.');
    } finally {setBusy(false);}
  }
  const selected=new Set(plan.contactIds);
  const visible=contacts.filter(row=>row.email.toLowerCase().includes(filter.trim().toLowerCase()));
  const emails=plan.steps.filter(step=>step.kind==='email').length;
  return <div className="rf-flow">
    <Link className="rf-dash-text-link" href={base} onClick={event=>{if(dirty && !window.confirm('Discard unsaved changes?'))event.preventDefault();}}>All workflows</Link>
    <PageHeader title={plan.name||'New workflow'} description={emails+' emails · '+plan.contactIds.length+' contacts · '+plan.timeZone}>
      <div className="rf-flow-row"><Badge status={status}/>
        {plan.id && <Link className={secondary} href={'/app/analytics?view=automation&id='+plan.id}><Activity/>Analytics</Link>}
        {plan.id && <button className={secondary} disabled={locked||dirty} onClick={()=>perform('copy')}><Copy/>Copy as draft</button>}
        {editable && <button className="rf-dash-button" disabled={locked} onClick={()=>perform('save')}>Save draft</button>}
        {active && <button className="rf-dash-button" disabled={locked} onClick={()=>perform('pause')}>Pause</button>}
        {paused && <button className="rf-dash-button" disabled={locked} onClick={()=>perform('resume')}>Resume</button>}
        {(active||paused) && <button className={secondary} disabled={locked} onClick={()=>perform('cancel')}>Cancel workflow</button>}
      </div>
    </PageHeader>

    {failure && <p role="alert" className="rf-manage-error">{failure}</p>}
    <p role="status">{locked?'Updating workflow…':notice||(dirty?'Unsaved draft':'')}</p>
    <fieldset className="rf-flow-grid" disabled={locked || !editable}>
      <section className="rf-flow-map" aria-label="Workflow canvas">
        <div className="rf-flow-pin"><Users/>Enrol with consent</div>
        {plan.steps.map((step,i)=>{
          const Icon=step.kind==='email'?Mail:step.kind==='delay'?Clock3:GitBranch;
          return <article key={i} className={'rf-flow-node '+step.kind}>
            <header><span><Icon/></span><b>{i+1}. {step.kind==='email'?'Send email':step.kind==='delay'?'Wait':'Condition'}</b>
              {editable && <div className="rf-flow-row">
                <button aria-label={'Move step '+(i+1)+' up'} disabled={!i} onClick={()=>move(i,i-1)}><ArrowUp/></button>
                <button aria-label={'Move step '+(i+1)+' down'} disabled={i===plan.steps.length-1} onClick={()=>move(i,i+1)}><ArrowDown/></button>
                <button aria-label={'Delete step '+(i+1)} onClick={()=>change({steps:plan.steps.filter((_,n)=>n!==i)})}><Trash2/></button>
              </div>}
            </header>
            {step.kind==='email'?<>
              <div className="rf-flow-row"><strong>{step.name}</strong>
                {editable && <TemplatePicker choose={card=>replace(i,{kind:'email',name:card.name,key:card.id,subject:card.subject,revision:card.revision})}/>}
              </div>
              <label>Subject<input maxLength={300} value={step.subject} onChange={e=>replace(i,{...step,subject:e.target.value})}/></label>
            </>:step.kind==='delay'?<label>Minutes (up to 30 days)
              <input type="number" min={1} max={43200} value={step.minutes} onChange={e=>replace(i,{...step,minutes:Number(e.target.value)})}/>
              <small>{Math.floor(step.minutes/1440)} days · {Math.floor(step.minutes%1440/60)} hours · {step.minutes%60} min</small></label>:<>
              <label>If contact<select value={step.test} onChange={e=>replace(i,{...step,test:e.target.value as typeof step.test})}>
                <option value="opened">Opened a workflow email</option><option value="clicked">Clicked a workflow link</option>
                <option value="company">Has a company</option><option value="tag">Has tag</option></select></label>
              {step.test==='tag' && <label>Exact tag<input value={step.tag} onChange={e=>replace(i,{...step,tag:e.target.value})}/></label>}
              <div className="rf-flow-paths"><b>Yes → Step {i+2}</b>
                <label>No → Skip
                  <input type="number" min={1} max={plan.steps.length-i-1} value={step.skip} onChange={e=>replace(i,{...step,skip:Number(e.target.value)})}/>
                  {i+1+step.skip===plan.steps.length?'End':'Go to step '+(i+2+step.skip)}
                </label>
              </div>
            </>}
          </article>;
        })}
        {editable && <div className="rf-flow-add rf-flow-row">
          <span className="rf-flow-email"><Mail/>Add email<TemplatePicker choose={card=>change({steps:[...plan.steps,{kind:'email',key:card.id,subject:card.subject,name:card.name,revision:card.revision}]})}/></span>
          <button onClick={()=>change({steps:[...plan.steps,{kind:'delay',minutes:1440}]})}><Clock3/>Delay</button>
          <button onClick={()=>change({steps:[...plan.steps,{kind:'branch',test:'company',tag:'',skip:1}]})}><GitBranch/>Branch</button>
        </div>}
        <div className="rf-flow-pin">End sequence</div>
      </section>
      <aside className="rf-dash-panel rf-flow-settings">
        <h2>Workflow settings</h2>
        <label>Workflow name<input value={plan.name} maxLength={150} onChange={e=>change({name:e.target.value})}/></label>
        <Link className="rf-dash-text-link" href="/app/settings/sending">Manage sending accounts</Link><label>Sender<select value={plan.emailAccountId} onChange={e=>change({emailAccountId:e.target.value})}>
          <option value="">Choose account</option>
          {accounts.map(account=><option key={account.id} value={account.id}>{account.name} · {account.fromEmail}</option>)}
        </select></label>
        <label>Time zone<select value={plan.timeZone} onChange={e=>change({timeZone:e.target.value})}>
          {[...new Set([plan.timeZone,...zones])].map(zone=><option key={zone}>{zone}</option>)}
        </select></label>
        <label>Local start<input type="datetime-local" value={plan.start} onChange={e=>change({start:e.target.value})}/>
          <small>Leave blank to start on activation.</small></label>
        <label>Send limit per rolling 24 hours<input type="number" min={1} max={500} value={plan.dailyLimit} onChange={e=>change({dailyLimit:Number(e.target.value)})}/></label>
        {editable && <>
          <h2>Audience · {selected.size} / 250</h2>
          <label>Find contacts<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Search by email"/></label>
          <div className="rf-flow-list">
            {visible.map(row=><label key={row.id}><input type="checkbox" checked={selected.has(row.id)}
              disabled={selected.size>=250&&!selected.has(row.id)} onChange={e=>{
                if(e.target.checked)selected.add(row.id);else selected.delete(row.id);
                change({contactIds:[...selected]});
              }}/>{row.email}</label>)}
            {!visible.length && <p>No matching contacts.</p>}
          </div>
          <button className="rf-dash-text-link" onClick={()=>change({contactIds:[]})}>Clear selection</button>
        </>}
        <p>Replies, opt-outs and suppressions stop future sends. Pausing keeps elapsed wait time. A message already admitted to a provider can still arrive.</p>
      </aside>
    </fieldset>
    {!dirty && emails>0 && <section className="rf-dash-panel rf-flow-review">
      <h2>Saved email previews</h2>
      {plan.steps.map((step,i)=>step.kind==='email' && <details key={i}>
        <summary>Step {i+1} / {step.name}</summary>
        <EmailPreview subject={step.subject} html={detail.previews['flow-'+(i+1)]}/>
      </details>)}
    </section>}
    {editable && <div className="rf-dash-panel rf-flow-review">
      <h2>Review enrolment</h2>
      <p>Verify the sender, audience and template subjects before activating. Every selected contact will enter once.</p>
      <label><input type="checkbox" disabled={dirty||locked||!selected.size} checked={consent} onChange={event=>setConsent(event.target.checked)}/>
        I have documented opt-in for these contacts to receive this sequence.</label>
      <div className="rf-flow-row"><button disabled={locked} className={secondary} onClick={()=>perform('save')}>Save draft</button>
        <button className="rf-dash-button" disabled={locked||dirty||!consent||!plan.emailAccountId||!emails} onClick={()=>perform('activate')}>{plan.start?'Schedule workflow':'Activate workflow'}</button>
      </div>
    </div>}
    {!!runs.length && <section className="rf-dash-panel">
      <div className="rf-dash-panel-heading"><h2>{editable?'Selected contacts':'Execution history'}</h2>
        {!editable && <button className={secondary} disabled={locked} onClick={()=>refresh(()=>router.refresh())}><Activity/>Refresh</button>}
      </div>
      <div className="rf-dash-table-scroll"><table>
        <thead><tr><th>Recipient</th><th>Consent (UTC)</th><th>Progress</th><th>Next check</th><th>History</th><th>Controls</th></tr></thead>
        <tbody>{runs.map(run=><tr key={run.id}><th>{run.normalizedEmail}</th>
          <td>{run.withdrawnAt?'Withdrawn':display(run.consentAt)||'Awaiting opt-in'}</td>
          <td>{run.outcome||('Step '+(run.cursor+1))}</td>
          <td>{paused?'Paused':display(run.nextAt)}</td>
          <td><details><summary>{run.jobs.length} email jobs</summary>
            {run.trail.map((line,i)=><p key={i}>{line}</p>)}
            {run.jobs.map(job=><p key={job.stepKey}>{job.stepKey} · {job.status} · {job.attemptCount} attempts · {display(job.sentAt||job.availableAt)} {job.lastErrorCode}</p>)}
          </details></td>
          <td>{(active||paused)&&!run.outcome && <button disabled={locked} className="rf-dash-text-link" onClick={()=>perform('withdraw',run.id)}>Withdraw consent</button>}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </div>;
}
