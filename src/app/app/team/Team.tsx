'use client';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Minus, UserPlus, X } from 'lucide-react';
import { assignable, canAssign, grants, permitted, roles, roleName, type Permission } from '@/lib/auth/permissions';
import type { teamData } from '@/lib/auth/workspaces';

type Data = Awaited<ReturnType<typeof teamData>>;
type Task = { action: 'invite' | 'member' | 'transfer' | 'revoke'; title: string; email?: string; memberId?: string; role?: string; id?: string };
const date = (time: Date) => new Date(time).toISOString().slice(0,10);
const tabs = ['Members','Invitations','Permissions','Audit log'];

export function Team({data, role, workspaceId, search}:{data: Data;role:string;workspaceId:string;search:string}) {
  const [tab,setTab] = useState(search ? 3 : 0);
  const [filter,setFilter] = useState('');
  const [query,setQuery] = useState('');
  const [status,setStatus] = useState('');
  const [task,setTask] = useState<Task>();
  const [busy,setBusy] = useState(false);
  const [refreshing,refresh] = useTransition();
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const choices = assignable.filter(target => canAssign(role,target));
  const rows = data.members.filter(m => (!filter || filter === (m.role==='MEMBER'?'MANAGER':m.role)) &&
    (!status || status === (m.deactivatedAt ? 'inactive' : m.user.emailVerified ? 'active' : 'pending')) &&
    [m.user.email,m.user.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  function open(next:Task) {
    setMessage(''); setError(''); setTask(next);
    dialog.current?.showModal();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task || busy) return;
    setBusy(true); setError('');
    try {
      const form = Object.fromEntries(new FormData(event.currentTarget));
      const response = await fetch('/api/workspaces', { method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...task,...form,workspaceId}) });
      if (!response.ok) {
        setError(response.status===429?'Please wait before trying again.':'Check your access, password and recipient. Refresh if the team changed.');
        return;
      }
      dialog.current?.close();
      setMessage(task.action==='invite'?'Invitation sent. The link expires in 48 hours.':'Team access updated.');
      refresh(()=>router.refresh());
    } catch { setError('Connection interrupted. Refresh to check the result.'); }
    finally { setBusy(false); }
  }
  return <section className="rf-team" aria-busy={refreshing}>
    <header><div><h1>Team members</h1><p>Manage access to this workspace and review administrative activity.</p></div>
      <button className="rf-dash-button" onClick={()=>open({action:'invite',title:'Invite a member'})}><UserPlus size={16}/>Invite member</button></header>
    <nav aria-label="Team sections">{tabs.map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>setTab(i)}>{label}
      {i<2 && <small>{i===0?data.members.length:data.invitations.length}</small>}</button>)}</nav>
    {message && <p role="status">{message}</p>}
    <div className="rf-dash-panel">
      {tab===0 && <>
        <div className="rf-team-filters"><input type="search" placeholder="Search name or email" aria-label="Search members" value={query} onChange={e=>setQuery(e.target.value)}/>
          <select aria-label="Filter by role" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All roles</option>{roles.map(r=><option key={r} value={r}>{roleName(r)}</option>)}</select>
          <select aria-label="Filter by status" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="pending">Unverified</option><option value="inactive">Deactivated</option></select></div>
        <div className="rf-dash-table-scroll"><table aria-label="Members"><thead><tr><th>Member</th><th>Role</th><th>Status</th><th>Joined (UTC)</th><th>Access</th></tr></thead>
          <tbody>{rows.map(m=>{
            const editable = canAssign(role,m.role==='MEMBER'?'MANAGER':m.role);
            return <tr key={m.id}><th scope="row"><strong>{m.user.name || m.user.email.split('@')[0]}</strong><span>{m.user.email}</span></th>
              <td>{editable ? <select aria-label={'Role for '+m.user.email} value={m.role==='MEMBER'?'MANAGER':m.role}
                onChange={e=>open({action:'member',title:'Change role to '+roleName(e.target.value),role:e.target.value,memberId:m.id,email:m.user.email})}>
                {choices.map(r=><option key={r} value={r}>{roleName(r)}</option>)}</select>:roleName(m.role)}</td>
              <td>{m.deactivatedAt ? 'Deactivated' : m.user.emailVerified?<small>Active</small>:'Unverified'}</td><td>{date(m.createdAt)}</td>
              <td>{editable && <div className="rf-team-actions">
                {permitted(role,'workspace:transfer') && !m.deactivatedAt && m.user.emailVerified && <button onClick={()=>open({action:'transfer',title:'Transfer ownership and become an admin',memberId:m.id,email:m.user.email})}>Transfer ownership</button>}
                <button onClick={()=>open({action:'member',role:m.deactivatedAt?'ENABLE':'DISABLE',title:m.deactivatedAt?'Reactivate access':'Deactivate access',memberId:m.id,email:m.user.email})}>{m.deactivatedAt?'Reactivate':'Deactivate'}</button>
                <button className="danger" onClick={()=>open({action:'member',role:'REMOVE',title:'Remove member',memberId:m.id,email:m.user.email})}>Remove</button>
              </div>}</td></tr>;
          })}</tbody></table></div>
        {!rows.length && <p>No members match these filters.</p>}
      </>}
      {tab===1 && <>{!data.invitations.length && <p>No pending invitations.</p>}
        {data.invitations.map(i=><div className="rf-team-line" key={i.id}><div><strong>{i.email}</strong>
          <span>{roleName(i.role)} · {new Date(i.expiresAt).getTime()<=data.asOf?'Expired':'Expires'} {new Date(i.expiresAt).toISOString().slice(0,16).replace('T',' ')} UTC</span></div>
          {canAssign(role,i.role==='MEMBER'?'MANAGER':i.role) && <div className="rf-team-actions">
            <button onClick={()=>open({action:'invite',title:'Resend invitation and replace previous link',email:i.email,role:i.role})}>Resend</button>
            <button className="danger" onClick={()=>open({action:'revoke',id:i.id,title:'Revoke invitation',email:i.email})}>Revoke</button></div>}</div>)}</>}
      {tab===2 && <div className="rf-dash-table-scroll"><table aria-label="Workspace permissions"><thead><tr><th>Permission</th>{roles.map(r=><th key={r}>{roleName(r)}</th>)}</tr></thead>
        <tbody>{(Object.keys(grants) as Permission[]).map(key=><tr key={key}><th scope="row">{key.replace(':',' · ')}</th>
          {roles.map(r=><td key={r}>{permitted(r,key)?<Check size={17} aria-label="Allowed" color="#047857"/>:<Minus size={17} aria-label="Denied" color="#94a3b8"/>}</td>)}</tr>)}</tbody></table></div>}
      {tab===3 && <><form action="/app/team" className="rf-team-filters"><input aria-label="Find audit entries" name="q" placeholder="Action, resource or actor email" defaultValue={search} maxLength={100}/><button className="rf-dash-button">Search</button></form>
        <p>Latest 100 matches · UTC</p>{!data.logs.length && <p>No activity found.</p>}
        {data.logs.map(entry=><div className="rf-team-line" key={entry.id}><div><strong>{entry.action}</strong><span>{entry.entityType} · {entry.actorMember?.user.email || 'System or former member'}</span></div>
          <time>{new Date(entry.createdAt).toISOString().slice(0,19).replace('T',' ')}</time></div>)}</>}
    </div>
    <dialog ref={dialog} aria-labelledby="team-title" onCancel={e=>{if(busy)e.preventDefault();}} onClose={()=>setTask(undefined)}>
      {task && <form onSubmit={submit}><header><h2 id="team-title">{task.title}</h2><button type="button" aria-label="Close dialog" disabled={busy} onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
        {task.email ? <p>{task.email}</p> : <><label>Email address<input name="email" type="email" required maxLength={254}/></label>
          <label>Workspace role<select name="role" defaultValue="VIEWER">{choices.map(r=><option value={r} key={r}>{roleName(r)}</option>)}</select></label><p>Invitees must verify this address within 48 hours.</p></>}
        <label>Current password<input name="password" type="password" autoComplete="current-password" maxLength={128}/></label>
        <p>OAuth-only accounts can use a sign-in from the last 15 minutes.</p>
        {error && <p role="alert">{error}</p>}
        <button className="rf-dash-button" disabled={busy}>{busy?'Saving…':task.action==='invite'?'Send invitation':'Confirm change'}</button>
      </form>}
    </dialog>
  </section>;
}
