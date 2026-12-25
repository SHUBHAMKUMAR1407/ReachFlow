import Link from 'next/link';
import { ArrowDownToLine, ArrowUpRight, ChevronLeft, ChevronRight, Search, ArrowDown, ArrowUp, ArrowUpDown, Send, Layers3, BadgeCheck, MailWarning } from 'lucide-react';
import { metricLabels, signals, rateText, reportUrl, type Filter, type Report, type Metric } from '@/lib/management/report-model';
import { PageHeader } from './Shared';
import { ReportTrend } from './ReportTrend';
import { ComparisonBars, ComparisonPicker } from './ComparisonPicker';
import './analytics.css';

const number=(n:number)=>n.toLocaleString('en-US');
const token=(value:string)=>value.toLowerCase().replaceAll('_',' ');
const badge=(state:string)=><span className={'rf-dash-status rf-dash-status-'+state.toLowerCase()}>{token(state)}</span>;
const base='/app/analytics';
function retain(filters:Filter,keys:string[]) {
  return Object.entries(filters).filter(([key,val])=>!keys.includes(key)&&val)
    .map(([key,val])=><input key={key} type="hidden" name={key} value={val}/>);
}

function Filters({filters:f,privileged}:Report) {
  const delivery=f.view==='delivery';
  const views=[['campaigns','Campaigns'],['automation','Automation'],['delivery','Delivery log']] as const;
  return <>
    <nav className="rf-manage-tabs" aria-label="Report type">{views.map(([view,title])=>{
      if (view==='delivery'&&!privileged) return null;
      const reset=view==='automation'&&f.view!=='automation';
      return <Link key={view} aria-current={view===f.view?'page':undefined}
        href={reportUrl(f,{view,page:1,sort:'',status:'',scope:'all',q:'',...(reset?{id:'',compare:''}:{})})}>{title}</Link>;
    })}</nav>
    <form key={reportUrl(f)} action={base} className="rf-dash-panel ra-tools">
      {retain(f,['page','start','end','interval','q','status','scope'])}
      <label><span>From · UTC</span><input name="start" type="date" required defaultValue={f.start}/></label>
      <label><span>Through · UTC</span><input name="end" type="date" required defaultValue={f.end}/></label>
      <label><span>Group by</span><select name="interval" defaultValue={f.interval}>
        <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option></select></label>
      {f.view!=='automation'&&!f.id && !f.compare && <label><span>Source</span><select name="scope" defaultValue={f.scope}>
        <option value="all">All sends</option><option value="campaigns">Campaigns</option><option value="automation">Workflows</option></select></label>}
      {delivery && <label><span>Outcome</span><select name="status" defaultValue={f.status}>
        <option value="">All outcomes</option>
        {['SENT','DELIVERED','BOUNCED','FAILED','REJECTED','UNCERTAIN','COMPLAINED','UNSUBSCRIBED','SUPPRESSED','PENDING','RETRY','CLAIMED','SENDING'].map(v=><option value={v} key={v}>{token(v)}</option>)}
      </select></label>}
      {(!f.id || delivery) && <label className="ra-search"><span>Search</span>
        <span><Search size={15}/><input type="search" name="q" maxLength={100} autoComplete="off" defaultValue={f.q} placeholder={delivery?'Name or recipient':'Search by name'}/></span></label>}
      <button className="rf-dash-button">Apply filters</button>
      <Link href={base} className="rf-dash-text-link">Reset</Link>
    </form>
  </>;
}

function Summary({summary:s,filters,undated,unassigned}:Report) {
  const automation=filters.view==='automation';
  const main=automation ? [
    [Layers3,'Workflows',s.workflows,'of '+number(s.totalWorkflows)+' workspace workflows'],
    [Send,'Enrolled',s.enrolled,number(s.active)+' still in progress'],
    [BadgeCheck,'Completed',s.completed,'Terminal completions'],
    [MailWarning,'Failed runs',s.errors,number(s.cancelled)+' cancelled · '+number(s.stopped)+' stopped'],
  ] as const:[
    [Layers3,'Total campaigns',s.totalCampaigns,number(s.campaigns)+' in report · '+number(s.workflows)+' workflows'],
    [Send,'Emails sent',s.sent,'Accepted by the sender'],
    [BadgeCheck,'Verified deliveries',s.delivered,'SES confirmations'],
    [MailWarning,'Failed',s.failed,number(s.uncertain)+' uncertain outcomes'],
  ] as const;
  return <>
    <div className="ra-metrics">{main.map(([Icon,label,value,note])=><article className="rf-dash-panel" key={label}>
      <div className="ra-line"><h2>{label}</h2><span><Icon size={17}/></span></div>
      <strong>{number(value)}</strong><p>{note}</p>
    </article>)}</div>
    <div className="rf-dash-panel ra-counts">{(['sent','delivered','bounced','rejected','failed','uncertain','suppressed','pending','complained','unsubscribed'] as Metric[]).map(k=>
      <div key={k}><span>{metricLabels[k]}</span><strong>{number(s[k])}</strong></div>)}</div>
    <section className="rf-dash-panel ra-signals">
      <div className="ra-line"><h2>Engagement &amp; consent</h2><p>{number(s.tracked)} of {number(s.sent)} sends had tracking enabled</p></div>
      <dl>{signals.map(key=><div key={key}>
        <dt>{metricLabels[key]} {['opened','clicked'].includes(key)&&<small>Estimate</small>}</dt>
        <dd>{rateText(s,key)} <span>{number(s[key])} emails</span></dd>
      </div>)}</dl>
      <p>Opens and clicks estimate human activity. Privacy proxies and scanners can trigger them. Replies and opt-outs count stored signals. N/A means no eligible sends.</p>
      {!!undated && <p>{undated} accepted jobs have no send date and are excluded.</p>}
      {!!unassigned && <p>{unassigned} workspace unsubscribe records in this period have no message reference and are excluded from campaign rates.</p>}
    </section>
  </>;
}

function Sort({filters:f,label,field}:{filters:Filter;label:string;field:string}) {
  const current=f.sort===field, Icon=current?f.order==='desc'?ArrowDown:ArrowUp:ArrowUpDown;
  return <th scope="col" aria-sort={current?f.order==='asc'?'ascending':'descending':undefined}>
    <Link href={reportUrl(f,{page:1,sort:field,order:current&&f.order==='desc'?'asc':'desc'})}>{label}<Icon size={13}/></Link>
  </th>;
}

function DeliveryLog({filters,deliveries}:Report) {
  return <table><caption className="sr-only">Delivery outcomes for individual messages</caption><thead><tr>
    <Sort filters={filters} field="date" label="Job date (UTC)"/><Sort filters={filters} field="name" label="Campaign"/>
    <th>Recipient</th><th>Step</th><Sort filters={filters} field="status" label="Job status"/>
    <th>Observations</th><th>Reason</th><Sort filters={filters} field="attempts" label="Attempts"/>
  </tr></thead><tbody>{deliveries.map((row,i)=><tr key={i}>
    <td>{row.date}</td><th scope="row">{row.name}</th><td>{row.email}</td><td>{row.step}</td>
    <td>{badge(row.status)}</td>
    <td className="ra-wrap">{(['delivered','rejected','bounced','opened','clicked','replied','complained','unsubscribed'] as const)
      .filter(k=>row[k]).map(k=>metricLabels[k]).join(', ')||'No signal'}</td>
    <td>{row.reason||'—'}</td><td>{row.attempts}</td>
  </tr>)}</tbody></table>;
}

function Breakdown({steps,links,summary}:Report) {
  return <>
    {!!steps.length&&<section className="rf-dash-panel">
      <div className="ra-heading"><h2>Step performance</h2>
        <p>Reach counts distinct enrolled contacts with an execution record. Email results follow send dates.</p></div>
      <div className="rf-dash-table-scroll"><table><caption className="sr-only">Step progression and outcomes</caption><thead>
        <tr>{['Step','Action','Reached','Yes / No','Sent','Delivered','Bounced','Failed','Estimated opens','Estimated clicks','Replies'].map(key=><th scope="col" key={key}>{key}</th>)}</tr>
      </thead><tbody>{steps.map(step=><tr key={step.position}>
        <th scope="row">{step.position}. {step.label}</th><td>{step.kind}</td><td>{step.reached}</td>
        <td>{step.kind==='branch'?step.yes+' / '+step.no:'—'}</td>
        {step.kind==='email'?<><td>{step.sent}</td><td>{step.delivered}</td><td>{step.bounced}</td><td>{step.failed}</td>
          <td>{rateText(step,'opened')}</td><td>{rateText(step,'clicked')}</td><td>{step.replied}</td></>:<td colSpan={7}>—</td>}
      </tr>)}</tbody></table></div>
    </section>}
    <section className="rf-dash-panel ra-links"><h2>Link performance</h2>
      <p>Only matching static links are listed, by position in the email. Each message counts once per destination.</p>
      {links.map(link=><div className="ra-link" key={link.step+link.label}>
        <b>{link.step} · {link.label}</b><meter min="0" max={Math.max(1,summary.tracked)} value={link.clicks}/><span>{link.clicks} clicked</span>
      </div>)}
      {!links.length && <p>No attributed link clicks. Older clicks and personalised URLs can lack a match.</p>}
    </section>
  </>;
}

function PerformanceTable({filters:f,rows}:Report) {
  const automation=f.view==='automation';
  const columns=automation?['enrolled','completed','errors','cancelled','sent','delivered','failed','openRate','clickRate']
    :['sent','delivered','bounced','failed','rejected','openRate','clickRate','replied','unsubscribed'];
  return <table>
    <caption className="sr-only">Comparison for selected dates</caption>
    <thead><tr><Sort filters={f} label={automation?'Workflow':'Campaign or workflow'} field="name"/><th>Status</th>
      {columns.map(k=><Sort key={k} filters={f} label={k==='openRate'?'Open est.':k==='clickRate'?'Click est.':metricLabels[k as Metric]} field={k}/>)}
    </tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}>
      <th scope="row"><Link href={reportUrl(f,{id:row.id,compare:'',q:'',page:1,scope:'all',view:row.workflow?'automation':'campaigns'})}>{row.name}<ArrowUpRight size={13}/></Link>
        <small>{row.workflow?'Workflow':'Campaign'}{!row.tracking?' · Tracking off':''}</small></th>
      <td>{badge(row.status)}</td>
      {columns.map(k=><td key={k}>{k==='openRate'?rateText(row,'opened'):k==='clickRate'?rateText(row,'clicked'):number(row[k as Metric])}</td>)}
    </tr>)}</tbody>
  </table>;
}

export function AnalyticsReport({data}:{data:Report}) {
  const {filters:f,privileged,total,perPage:pageSize,name}=data;
  const workflow=f.view==='automation';
  const log=f.view==='delivery';
  const pages=Math.max(1,Math.ceil(total/pageSize));
  const tableTitle=log?'Recipient deliveries':workflow?'Workflow comparison':'Campaign performance';
  const reset=reportUrl(f,{id:'',compare:'',q:'',page:1,status:'',scope:'all'});
  return <div className="ra">
    <PageHeader title={name||'Analytics'} description={name?'Individual performance · '+f.start+' to '+f.end+' UTC':'Delivery, engagement and workflow outcomes across this workspace.'}>
      {(privileged || data.canExport) && <a href={reportUrl(f,{page:1},true)} className="rf-dash-button" download><ArrowDownToLine size={16}/>Export CSV</a>}
    </PageHeader>
    <Filters {...data}/>
    <div className="ra-line ra-scope"><div>
      {(f.id||f.compare)&&<Link href={reset}>Clear selection</Link>}
      {f.id && <Link href={data.steps.length?'/app/automation?flow='+f.id:'/app/campaigns/'+f.id}>{data.steps.length?'Workflow history':'Campaign details'} <ArrowUpRight size={14}/></Link>}
      {privileged&&!log&&<Link href={reportUrl(f,{view:'delivery',page:1,sort:'date',order:'desc',q:'',scope:workflow?'automation':f.scope})}>View delivery log</Link>}
    </div><span>Updated {data.generatedAt.slice(0,16).replace('T',' ')} UTC</span></div>
    {!privileged && <p className="rf-dash-notice">Workspace members see aggregate results. Recipient details require administrator access.</p>}
    <Summary {...data}/>
    {f.compare && !log && data.rows.length>1 && <ComparisonBars key={f.compare} rows={data.rows}/>}
    <ReportTrend key={reportUrl(f)} trend={data.trend} activity={data.activity} automation={workflow}/>
    {f.id && !log && <Breakdown {...data}/>}
    <section className="rf-dash-panel">
      <div className="ra-line ra-heading"><div><h2>{tableTitle}</h2><p>{number(total)} results · Click a column heading to sort</p></div>
        {!log&&!f.id && <ComparisonPicker key={reportUrl(f)} filters={f} rows={data.rows}/>}
      </div>
      {!total || f.page>pages ?<div className="ra-empty"><h3>{!total?'No matching records':'This page is empty'}</h3>
        <p>Change the dates or remove a filter.</p><Link href={base}>Reset filters</Link></div>:
        <div className="rf-dash-table-scroll" tabIndex={0} role="region" aria-label={tableTitle}>
          {log?<DeliveryLog {...data}/>:<PerformanceTable {...data}/>}
        </div>}
      {pages>1&&<nav className="rf-dash-pagination" aria-label="Report pages"><span>Page {f.page} of {pages}</span>
        <div>{f.page>1&&<Link href={reportUrl(f,{page:f.page-1})}><ChevronLeft size={14}/> Previous</Link>}
          {f.page<pages&&<Link href={reportUrl(f,{page:f.page+1})}>Next <ChevronRight size={14}/></Link>}</div>
      </nav>}
    </section>
    <details className="rf-dash-panel ra-guide"><summary>How these numbers are calculated</summary>
      <p>The campaign total covers the entire workspace. Rows include drafts created in the period and campaigns with matching jobs or enrolments. The selected name, status and dates narrow the report.</p>
      <p>Sent counts distinct accepted messages, including follow-ups. Delivery and rejection require SES evidence. SMTP acceptance alone leaves delivery unknown. Bounces, complaints and rejections can overlap other job states. Uncertain outcomes stay separate.</p>
      <p>Each observed signal counts once per message through the report refresh. Late observations update earlier send cohorts. Open and click percentages divide by tracked sends. Other rates divide by all sends. Replies depend on mailbox observations. Unsubscribes need a matching message.</p>
      <p>Weeks begin on Monday. Partial weeks and months include only dates inside the filter. Enrolment totals use the original consent date and current run outcome. A completed sequence can end without sending if a branch skips all mail.</p>
      <p>CSV downloads include every matching page, up to 25,000 rows. Narrow the dates for larger exports.</p>
    </details>
  </div>;
}
