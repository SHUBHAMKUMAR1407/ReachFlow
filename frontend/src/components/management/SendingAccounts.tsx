'use client';

import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Activity, ArrowUpRight, Check, Copy, Globe2, Mail, Pause, Play, Plus, ShieldCheck, Star, X, PlugZap, Trash2 } from 'lucide-react';
import { connectionPassed, gmailTokenCheck, gmailCheck, personalGmail } from '@/lib/gmail';
import type { SendingDashboard } from '@/lib/management/sending';
import { PageHeader } from '@/components/dashboard/Shared';
import './sending.css';

type Account=SendingDashboard['accounts'][number];
type Domain=SendingDashboard['domains'][number];
type Modal={form:'google'|'create'|'edit'|'addDomain'|'policy'|'changeSelector'|'confirm';account?:Account;domain?:Domain;action?:string};
const secondary='rf-dash-button rf-dash-button-secondary';
const stamp=(value?:string)=>value?value.slice(0,16).replace('T',' ')+' UTC':'Never';
const guide:Record<string,string>={
  GOOGLE_REAUTH:'Reconnect Gmail to restore access.',
  GOOGLE_ERROR:'Google could not verify this mailbox. Try again.',
  SMTP_AUTH:'Authentication failed. Check the mailbox, app password and SMTP access.',
  SMTP_CONNECTION:'Check the server allowlist, network and port. Use 465 for TLS or 587 for STARTTLS.',
  TLS:'The TLS handshake failed. Check the hostname, certificate chain and TLS mode.',
  CONFIG:'Review encrypted settings and the deployment SMTP host allowlist.',
  SES_ACCESS:'Check the server region, AWS role and permission to read the SES account and identity.',
  SES_IDENTITY:'Verify this domain in the configured SES region. Enable Easy DKIM, publish its CNAMEs and test again.',
  SES_RESTRICTED:'Review SES production access, sending status and account health.',
  SES_QUOTA:'Check SES sending quota availability in the configured region.',
  SES_DKIM:'Publish the provider CNAME records shown under Domains. Recheck after DNS propagation.',
};
const confirmations:Record<string,string>={
  deactivate:'Deactivate this account? Waiting jobs for this sender will fail. Reactivation requires a new test.',
  disconnect:'Disconnect this sender? ReachFlow removes its saved credentials and cancels pending delivery. Reconnecting requires a new account. Revoke external credentials at the provider.',
  suspendDomain:'Suspend this domain and block new provider calls for every attached sender?',
  resumeDomain:'Resume verification for this domain? Recheck DNS before sending.',
  removeDomain:'Remove the domain and its ownership proof from ReachFlow? This leaves public DNS untouched.',
};
function Connection({account:a}:{account:Account}) {
  return <>
    <span className={'rs-chip '+(a.ready?'rs-good':a.active&&!a.disconnected?'rs-wait':'')}>{a.state}</span>
    <p>{connectionPassed(a.checkCode)?'Connected at last test':a.disconnected?'Disconnected':a.checkCode?'Test failed':'Untested'}</p>
    <small>{stamp(a.checkedAt)}</small>
    {a.checkCode && guide[a.checkCode] && <p role="alert" className="rs-fail">{guide[a.checkCode]}</p>}
  </>;
}
function CopyValue({value}:{value:string}) {
  const [label,setLabel]=useState('Copy');
  return <div className="rs-value"><code>{value}</code>
    <button type="button" onClick={async()=>{
      try {await navigator.clipboard.writeText(value);setLabel('Copied');}
      catch {setLabel('Select text to copy');}
    }}>{label==='Copied'?<Check/>:<Copy/>}<span aria-live="polite">{label}</span></button></div>;
}
function Records({domain:d}:{domain:Domain}) {
  const records=[
    ['Domain ownership','TXT','_reachflow.'+d.name,d.proof,d.ownership,'Add this exact public value. Leave it in DNS for repeat checks.'],
    ['SPF','TXT',d.name,'v=spf1 include:amazonses.com ~all',d.spf,'SES example. Merge authorised mechanisms into one SPF record. For SMTP use your provider’s include. End with ~all or -all.'],
    ['DKIM','TXT',d.selector+'._domainkey.'+d.name,'',d.dkim,'SMTP requires a published public key from your mail service. Do not publish a private key. SES uses Easy DKIM below.'],
    ['DMARC','TXT','_dmarc.'+d.name,'v=DMARC1; p=none;',d.dmarc,'Monitoring example. Preserve stricter existing policies and review alignment with your provider.'],
  ] as const;
  return <div className="rs-records">
    <p>Publish records at the DNS provider. Some control panels append the domain automatically. Allow the DNS cache to expire, then run Check DNS. ReachFlow only reads DNS.</p>
    {records.map(([title,type,host,value,passed,note])=><article key={title}>
      <header><b>{title} · {type}</b><span className={'rs-chip '+(passed?'rs-good':'')}>{!d.checkedAt?'Not checked':passed?'Detected':'Check record'}</span></header>
      <CopyValue value={host}/>{value && <CopyValue value={value}/>}<p>{note}</p>
    </article>)}
    <h3>AWS SES · Easy DKIM</h3>
    {!d.selectors.length && <p>Use the domain identity in the authorised SES region to obtain your three signing CNAMEs. Connect and test SES to display public record names here.</p>}
    {d.selectors.map(s=><article key={s}><b>CNAME</b><CopyValue value={s+'._domainkey.'+d.name}/><CopyValue value={s+'.dkim.amazonses.com'}/></article>)}
  </div>;
}

const notices:Record<string,string> = {
  connected:'Gmail connected. Review the sender and your sending limits below.',
  expired:'Google authorization expired. Start again in this browser and workspace.',
  duplicate:'This Gmail address is already connected. Choose Reconnect to update its permissions.',
  personal:'Choose a personal @gmail.com account.',
  mismatch:'Choose the original Gmail address and refresh the sender settings.',
  cancelled:'Google authorization cancelled.',
  failed:'Connection failed. Check the Gmail API, test users and selected permissions in Google Cloud.',
};

export function SendingAccounts({data,gmailStatus}:{data:SendingDashboard;gmailStatus?:string}) {
  const {accounts,domains,policy}=data;
  const router=useRouter();
  const [tab,setTab]=useState<'accounts'|'domains'|'activity'>('accounts');
  const [modal,setModal]=useState<Modal|null>(null);
  const [provider,setProvider]=useState('SMTP');
  const [source,setSource]=useState('STORED');
  const [replace,setReplace]=useState(false);
  const [pending,transition]=useTransition();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState(gmailStatus && Object.hasOwn(notices,gmailStatus) ? notices[gmailStatus] : '');
  const [failure,setFailure]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const waiting=busy||pending;
  const connected=accounts.filter(a=>!a.disconnected);
  const ready=connected.filter(a=>a.ready).length;
  function open(value:Modal) {
    setFailure('');setMessage('');
    const defaultProvider = !data.operator ? 'Google' : data.gmailEnabled && !accounts.length ? 'Gmail' : 'SMTP';
    setProvider(value.form==='google'?'Google':value.account?.gmail ? 'Gmail' : value.account?.provider || defaultProvider);
    setSource(value.account?.source||'STORED');setReplace(false);
    setModal(value);dialog.current?.showModal();
  }
  function dismiss() {
    dialog.current?.close();setModal(null);setFailure('');
  }
  async function act(action:string,row?:{id:string;revision:number},values:Record<string,unknown>={}) {
    setBusy(true);setMessage('');setFailure('');
    try {
      const response=await fetch('/api/manage/accounts',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...values,action,id:row?.id,revision:row?.revision})});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error||'Action unavailable. Check your permissions.');
      dismiss();
      setMessage(action==='test'?(result.code===gmailCheck?'Gmail verified for 24 hours. No email sent.':result.code===gmailTokenCheck?'Google access verified.':result.code==='OK'?'Connection verified. No email sent.':guide[result.code]||'Test failed. Check sender settings.'):
        action==='create'?'Account saved. Click Test connection to verify your sender.':
        action==='verifyDomain'?'DNS check finished. Review the record results.':'Sending settings saved.');
      if(action==='addDomain')setTab('domains');
      transition(()=>router.refresh());
    } catch(error){setFailure(error instanceof Error && error.name==='Error'?error.message:'Unable to update sending settings. Try again.');}
    finally{setBusy(false);}
  }
  async function connectGoogle(form:HTMLFormElement) {
    setBusy(true);
    setFailure('');
    try {
      const account = modal?.account;
      const response = await fetch('/api/gmail/connect',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({replies:new FormData(form).has('replies'),id:account?.id,revision:account?.revision}),
      });
      const result = await response.json();
      if (!response.ok || !result.url) throw new Error(result.error || 'Unable to start Google authorization.');
      window.location.assign(result.url);
    } catch (error) {
      setFailure(error instanceof Error && error.name==='Error' ? error.message : 'Refresh the page and try again.');
      setBusy(false);
    }
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal || waiting)return;
    if (provider==='Google' && (modal.form==='google'||modal.form==='create')) {
      if (data.google.configured) void connectGoogle(event.currentTarget);
      return;
    }
    const form=event.currentTarget, values=Object.fromEntries(new FormData(form).entries());
    const from=modal.account||modal.domain;
    const payload:Record<string,unknown>={...values};
    for (const field of ['dailyLimit','perMinute','limit','port']) if (values[field])payload[field]=Number(values[field]);
    if (modal.form==='policy') {payload.paused=values.paused==='on';payload.confirm=true;}
    if (modal.form==='confirm')payload.confirm=true;
    if (modal.form==='create'||modal.form==='edit') {
      if (provider === 'Gmail' && !personalGmail(String(values.fromEmail).trim())) {
        setFailure('Enter your personal @gmail.com address. For a custom domain, choose SMTP over TLS.');
        return;
      }
      payload.provider=provider==='Gmail'?'SMTP':provider;
      payload.source=provider==='SMTP'?source:'STORED';
      if (provider==='SES')payload.reconnect=replace;
    }
    const password=form.elements.namedItem('pass') as HTMLInputElement|null;
    if(password)password.value='';
    void act(modal.action||modal.form,from,payload);
  }
  const sender=modal?.account,dns=modal?.domain;
  const gmail=provider==='Gmail';
  const providers=data.gmailEnabled || sender?.gmail ? ['Gmail','SMTP','SES'] : ['SMTP','SES'];
  if (!data.operator) providers.unshift('Google');
  const title=modal?({google:'Reconnect Gmail',create:'Connect sender',edit:'Edit sender',addDomain:'Add sending domain',changeSelector:'Update DKIM selector',
    policy:'Workspace policy',confirm:'Confirm change'}[modal.form]):'';
  return <div className="rs-settings">
    <PageHeader title="Sending accounts" description="Manage identities, verify DNS and control outbound mail for this workspace.">
      <button className="rf-dash-button" disabled={waiting} onClick={()=>open({form:'create'})}><Plus/>Add account</button>
    </PageHeader>
    <section className="rs-overview rf-dash-panel">
      <div><span><Mail/>Ready senders</span><b>{ready} <small>of {connected.length}</small></b></div>
      <div><span><Globe2/>Domains</span><b>{domains.length}</b></div>
      <div className="rs-volume"><span>24-hour reservations</span><b>{data.used} <small>/ {policy.dailySendLimit}</small></b>
        <progress max={policy.dailySendLimit} value={data.used} aria-label="Workspace reservation usage"/></div>
      <button className={secondary} disabled={waiting} onClick={()=>open({form:'policy'})}>
        {policy.sendingPaused?<Play/>:<Pause/>}{policy.sendingPaused?'Sending paused':'Sending policy'}</button>
    </section>
    {policy.sendingPaused && <p className="rf-dash-notice">Workspace sending is paused. Review policy before resuming.</p>}
    <nav aria-label="Sending settings" className="rf-manage-tabs">
      {(['accounts','domains','activity'] as const).map(key=><button key={key} aria-current={tab===key?'page':undefined}
        onClick={()=>{setTab(key);setMessage('');setFailure('');}}>{key==='accounts'?'Accounts':key==='domains'?'Domains':'Audit log'}</button>)}
      <button disabled={waiting} onClick={()=>transition(()=>router.refresh())}><Activity/>Refresh</button>
    </nav>
    <p role="status">{waiting?'Updating…':message}</p>
    {!modal && failure && <p role="alert" className="rs-fail">{failure}</p>}
    {tab==='accounts'&&<>
      <section className="rf-dash-panel">
        <div className="rf-dash-panel-heading"><div><h2>Sender identities</h2><p>Gmail renews access when sending. Test SMTP and SES connections every 24 hours.</p></div>
          <Link href="/app/analytics" className="rf-dash-text-link">Delivery analytics <ArrowUpRight/></Link></div>
        {!accounts.length?<div className="rf-dash-empty"><PlugZap/><h3>Connect your first sender</h3>
          <p>{!data.operator?'Connect Google to send from your personal Gmail address. SMTP and Amazon SES are also available.':'Connect an SMTP account or an approved Amazon SES identity.'}</p>
          <button className="rf-dash-button" onClick={()=>open({form:'create'})}>Add account</button></div>:
          <div className="rf-dash-table-scroll"><table><caption className="sr-only">Workspace sending accounts</caption><thead>
            <tr><th>Account</th><th>Status</th><th>Rolling usage</th><th>Delivery · 30 days</th><th>Controls</th></tr>
          </thead><tbody>{accounts.map(a=><tr key={a.id}><th scope="row"><div className="rs-person">
            <span>{a.provider==='GMAIL'?'Gmail':a.gmail?'Gmail':a.provider==='SES'?'SES':'SMTP'}</span><div><strong>{a.name}</strong> {a.preferred && <Star aria-label="Default account" fill="currentColor"/>}
              <p>{a.fromName} &lt;{a.fromEmail}&gt;</p><p>Reply to {a.replyTo||a.fromEmail}</p><small>{a.provider==='GMAIL'?(a.replies?'Google OAuth with reply tracking':'Google OAuth for sending'):a.source==='ENV'?'Deployment environment':a.provider==='SES'?'Server IAM':'Encrypted login'}</small></div>
          </div></th><td><Connection account={a}/></td>
          <td><strong>{a.used} / {a.dailyLimit}</strong><p>{a.perMinute} per minute</p>
            {a.providerLimit!==null && <p>SES {a.providerUsed} / {a.providerLimit} · {a.providerRate}/s at check</p>}</td>
          <td>{a.sent} accepted · {a.delivered} verified<p>{a.bounced} bounces · {a.complained} complaints</p>
            <p>{a.failed} failed · {a.uncertain} uncertain</p></td>
          <td>{!a.disconnected&&<div className="rs-actions">
            {a.active&&<button onClick={()=>act('test',a)} disabled={waiting}>Test connection</button>}
            {a.provider==='GMAIL'?
              <button disabled={waiting} onClick={()=>open({form:'google',account:a})}>Reconnect Gmail</button>:
              <button disabled={waiting} onClick={()=>open({form:'edit',account:a})}>Edit</button>}
            {a.ready&&!a.preferred&&<button disabled={waiting} onClick={()=>act('default',a)}>Make default</button>}
            <button disabled={waiting} onClick={()=>a.active?open({form:'confirm',account:a,action:'deactivate'}):act('activate',a)}>{a.active?'Deactivate':'Activate'}</button>
            <button disabled={waiting} className="rs-danger" onClick={()=>open({form:'confirm',account:a,action:'disconnect'})}>Disconnect</button>
          </div>}</td>
        </tr>)}</tbody></table></div>}
      </section>
      <div className="rs-foot"><ShieldCheck/><p>Gmail reply tracking checks campaign threads during scheduled follow-ups. Reservations include claims and provider attempts in the last 24 hours. Verified delivery needs SES evidence. Uncertain sends require reconciliation.</p></div>
    </>}
    {tab==='domains' && <section className="rf-dash-panel">
      <div className="rf-dash-panel-heading"><div><h2>Sending domains</h2><p>Verify ownership, SPF and DMARC every seven days. SMTP needs DKIM. SES needs verified Easy DKIM.</p></div>
        <button className={secondary} disabled={waiting} onClick={()=>open({form:'addDomain'})}><Plus/>Add domain</button></div>
      {!domains.length?<div className="rf-dash-empty"><Globe2/><h3>Verify a sending domain</h3><p>Add your exact From domain to generate its ownership record.</p></div>:
        <div className="rf-dash-table-scroll"><table><caption className="sr-only">Domain authorisation and authentication</caption>
          <thead><tr><th>Domain and DNS records</th><th>Ownership</th><th>Authentication</th><th>Controls</th></tr></thead>
          <tbody>{domains.map(d=><tr key={d.id}><th scope="row"><details open={!d.checkedAt}><summary>{d.name} · DNS instructions</summary>
            <Records domain={d}/></details></th>
            <td><span className={'rs-chip '+(d.ownership?'rs-good':'rs-wait')}>{d.suspended?'Suspended':d.expires&&Date.parse(d.expires)<Date.parse(data.asOf)?'Expired':d.ownership?'Ownership confirmed':'Pending'}</span>
              <p>{stamp(d.checkedAt)}</p>{d.expires&&<small>Proof expires {stamp(d.expires)}</small>}</td>
            <td>{['spf','dkim','dmarc'].map(key=><p key={key}>{key.toUpperCase()} · {!d.checkedAt?'Unknown':d[key as 'spf'|'dkim'|'dmarc']?'Detected':'Needs review'}</p>)}</td>
            <td><div className="rs-actions">
              <button disabled={waiting||d.suspended} onClick={()=>act('verifyDomain',d)}>Check DNS</button>
              <button disabled={waiting} onClick={()=>open({form:'changeSelector',domain:d})}>Edit selector</button>
              <button disabled={waiting} onClick={()=>open({form:'confirm',domain:d,action:d.suspended?'resumeDomain':'suspendDomain'})}>{d.suspended?'Resume':'Suspend'}</button>
              <button className="rs-danger" disabled={waiting} onClick={()=>open({form:'confirm',domain:d,action:'removeDomain'})}><Trash2/>Remove</button>
            </div></td>
          </tr>)}</tbody></table></div>}
    </section>}
    {tab==='activity'&&<section className="rf-dash-panel"><div className="rf-dash-panel-heading"><h2>Recent configuration activity</h2></div>
      {data.audits.length?data.audits.map(row=><div key={row.id} className="rs-audit"><time>{stamp(row.date)}</time><strong>{row.name}</strong><span>{row.action}</span></div>):<p className="rf-dash-empty">No sender changes recorded.</p>}
    </section>}

    <dialog ref={dialog} aria-labelledby="rs-heading" onCancel={event=>{if(waiting)event.preventDefault();else dismiss();}}>
      {modal && <form key={modal.form} onSubmit={submit}>
        <header><h2 id="rs-heading">{title}</h2><button aria-label="Close" disabled={waiting} type="button" onClick={dismiss}><X/></button></header>
        {modal.form==='confirm'&&<p>{confirmations[modal.action||'']} A provider handoff already in flight may finish.</p>}
        {modal.form==='policy'&&<>
          <label>Workspace limit · rolling 24 hours<input type="number" name="limit" min={1} max={100000} defaultValue={policy.dailySendLimit} required/></label>
          <label className="rs-check"><input name="paused" type="checkbox" defaultChecked={policy.sendingPaused}/>Suspend all workspace sends</label>
          <p>Paused senders cannot be admitted. Due jobs can fail. Pause any active campaigns and workflows first if they should be resumed later.</p>
        </>}
        {(modal.form==='addDomain'||modal.form==='changeSelector')&&<>
          {modal.form==='addDomain'&&<label>Domain<input name="domain" placeholder="example.com" required maxLength={240}/></label>}
          <label>SMTP DKIM selector<input name="selector" maxLength={63} required defaultValue={dns?.selector||'mail'}/></label>
          <p>Use the selector from your email provider. Changing it requires a new DNS check. AWS SES uses its own signing selectors.</p>
        </>}
        {(modal.form==='create'||modal.form==='edit')&&<>
          <div className="rs-providers" role="group" aria-label="Email provider">{providers.map(key=><button type="button" key={key} aria-pressed={provider===key} disabled={!!sender}
            onClick={()=>{setProvider(key);setSource('STORED');}}>{key==='Google'?'Gmail API':key==='Gmail'?'App password':key==='SMTP'?'SMTP over TLS':'Amazon SES'}</button>)}</div>
        </>}
        {provider==='Google' && (modal.form==='create'||modal.form==='google') && <div className="rs-gmail">
          {data.google.configured ? <>
            <p>Choose {sender?.fromEmail || 'a personal @gmail.com account'} to send campaigns from this workspace. Google will ask for permission to send email.</p>
            <label className="rs-check"><input type="checkbox" name="replies" defaultChecked={sender?.replies}/>Track campaign replies</label>
            <p>Reply tracking requests mailbox metadata access. ReachFlow checks headers on campaign threads for 30 days. A matched reply stops follow-ups configured to stop on reply.</p>
            <p>Disconnect removes saved access here. Manage Google permissions in <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">Google Account</a>.</p>
          </> : <>
            <h3>Set up Google for this app</h3>
            <p>Enable the <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer">Gmail API</a>. In Google Auth Platform, choose External and add your Gmail address as a test user.</p>
            <p>Create a <a href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noreferrer">Web application client</a> with both authorized redirect URIs.</p>
            {data.google.loginCallback && data.google.gmailCallback ? <>
              <CopyValue value={data.google.loginCallback}/><CopyValue value={data.google.gmailCallback}/>
            </> : <p>Configure AUTH_URL first.</p>}
            <p>Download the client JSON. Run this command in the project folder with the downloaded file path, then restart the app.</p>
            <code>npm run google:setup -- &quot;path/to/client_secret.json&quot;</code>
          </>}
        </div>}
        {(modal.form==='create'||modal.form==='edit')&&<>
          {provider!=='Google'&&<>
          <div className="rs-fields"><label>Account label<input name="name" defaultValue={sender?.name||(gmail?'Personal Gmail':'')} key={provider} maxLength={100} required placeholder="Customer success"/></label>
            <label>Sender name<input name="fromName" defaultValue={sender?.fromName||''} maxLength={100} required placeholder="Taylor at ReachFlow"/></label>
            <label>{gmail?'Gmail address':'From address'}<input type="email" name="fromEmail" defaultValue={sender?.fromEmail} required autoComplete="off" placeholder={gmail?"name@gmail.com":"hello@example.com"}/></label>
            {!gmail&&<label>Reply-to address<input type="email" name="replyTo" defaultValue={sender?.replyTo||''} placeholder="Defaults to sender"/></label>}</div>
          {gmail?<div className="rs-gmail">
            <p>Your Gmail address is used for both sending and replies. The connection is encrypted with TLS.</p>
            {sender&&<label className="rs-check"><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>Replace app password</label>}
            {(!sender||replace)&&<>
              <p>With 2-Step Verification on, <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">create a Google app password <ArrowUpRight size={14}/></a> for ReachFlow.</p>
              <label>Google app password<input key="gmail" name="pass" type="password" autoComplete="new-password" required maxLength={2000} placeholder="16 characters" autoCapitalize="none" spellCheck={false}/></label>
              <p>Use the app password here. Keep your regular Google password private.</p>
            </>}
          </div>:provider==='SMTP'?<>
            {data.operator&&!sender && <label>Credentials<select value={source} onChange={e=>setSource(e.target.value)}>
              <option value="STORED">Encrypted workspace login</option><option value="ENV">Server environment</option></select></label>}
            {source==='ENV'?<p>Operator SMTP uses server-managed deployment settings. Use the authorised deployment mailbox.</p>:<>
              <p>The From address is your SMTP login. Only approved deployment hosts are allowed. TLS and certificate verification are required.</p>
              {sender&&<label className="rs-check"><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>Replace login and password</label>}
              {(!sender||replace)&&<><div className="rs-fields"><label>SMTP server<input type="text" name="host" placeholder="smtp.example.com" autoComplete="off" required/></label>
                <label>Encryption<select name="port" defaultValue="587"><option value="587">STARTTLS · 587</option><option value="465">TLS · 465</option></select></label></div>
                <label>App password<input key="smtp" name="pass" type="password" required autoComplete="new-password" maxLength={2000}/></label></>}
            </>}
          </>:<>
            <p>AWS SES uses the authorised server identity, configured region and production quota. Workspace owners must use their platform-approved From address.</p>
            {sender&&<label className="rs-check"><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>Refresh server region and configuration set</label>}
          </>}
          <div className="rs-fields">
            <label>Max sends in 24 hours<input type="number" name="dailyLimit" min={1} max={100000} required defaultValue={sender?.dailyLimit||250}/></label>
            <label>Max sends per minute<input type="number" name="perMinute" min={1} max={1000} required defaultValue={sender?.perMinute||30}/></label>
          </div>
          <p>Use limits at or below your provider allowance. A new connection needs a successful test before sending.</p></>}
        </>}
        <p role="alert" className="rs-fail">{failure}</p>
        <footer><button type="button" className={secondary} disabled={waiting} onClick={dismiss}>Cancel</button>
          {(provider!=='Google'||data.google.configured||!['create','google'].includes(modal.form))&&<button className={'rf-dash-button '+(modal.form==='confirm'?'rs-critical':'')} disabled={waiting}>
            {waiting?'Saving…':(modal.form==='create'||modal.form==='google')&&provider==='Google'?'Connect Gmail':modal.form==='confirm'?'Confirm change':modal.form==='create'?'Connect account':'Save changes'}
          </button>}</footer>
      </form>}
    </dialog>
  </div>;
}
