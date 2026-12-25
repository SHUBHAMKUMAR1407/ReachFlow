'use client';
import { ContactProfile, CustomFields } from './ContactProfile';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import type { ManagementData, ManagementModule, ManagementRow, ComposerData } from '@/lib/management/types';
import { EmailPreview } from './EmailPreview';
import { EmptyState } from '@/components/dashboard/Shared';
export function stringField(row: Record<string, unknown>, key: string): string { const value = row[key]; return typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
function nested(row: Record<string, unknown>, key: string): Record<string, unknown> { const value = row[key]; return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
const columns: Record<ManagementModule, string[]> = { campaigns: ['Campaign','State','Recipients','Scheduled (UTC)','Updated (UTC)'], contacts: ['Email','Name','Company','Tags','Subscription'], lists: ['List','Members','Description'], templates: ['Name','Subject','Category','Updated (UTC)'], automation: ['Campaign','Step','Delay','State'], inbox: ['Contact','Campaign','Detected (UTC)','State'], suppression: ['Email','Reason','Suppressed (UTC)','State'] };
function values(module: ManagementModule, row: ManagementRow): string[] {
  const field = (key: string) => stringField(row, key), campaign = nested(row, 'campaign'), recipient = nested(row, 'campaignRecipient');
  if (module === 'campaigns') return [field('name'), field('archivedAt') ? 'Archived · ' + field('status') : field('status'), String(nested(row, '_count').recipients ?? 0), field('scheduledAt').replace('T',' ').slice(0,16), field('updatedAt').slice(0, 10)];
  if (module === 'contacts') return [field('email'), [field('firstName'),field('lastName')].join(' '), field('company'), Array.isArray(row.tags) ? row.tags.join(', ') : '', field('suppression') + (row.archivedAt ? ' · Archived' : '')];
  if (module === 'lists') return [field('name'), String(nested(row, '_count').members ?? 0), field('description')];
  if (module === 'templates') return [field('name'),field('subject'),field('category'),field('updatedAt').slice(0,10)];
  if (module === 'automation') return [stringField(campaign,'name'),field('stepKey'),`${Number(row.delaySeconds) / 3600} hours`,row.active ? 'Enabled' : 'Paused'];
  if (module === 'inbox') return [stringField(recipient,'normalizedEmail'),stringField(nested(recipient,'campaign'),'name'),field('occurredAt').replace('T',' ').slice(0,19),row.readAt ? 'Read' : 'Unread'];
  return [field('normalizedEmail'),field('reason'),field('suppressedAt').slice(0,10),row.active ? 'Active' : 'Inactive'];
}
export function ManagementTable({ module, data, manager, edit = manager, send = manager, lists = [] }: {
  module: ManagementModule;
  data: ManagementData;
  manager: boolean; edit?: boolean; send?: boolean;
  lists?: ComposerData['lists'];
}) {
  const router = useRouter(), [selected, setSelected] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<{ action: string; row?: ManagementRow }>(), [choices, setChoices] = useState<ComposerData['contacts']>([]), [activity, setActivity] = useState<Record<string, unknown>[]>([]);
  async function mutate(body: Record<string, unknown>, target = module) {
    const response = await fetch(`/api/manage/${target}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Operation failed'); return result;
  }
  async function open(action: string, row?: ManagementRow) {
    setError(''); setActivity([]); setNotice(''); setDialog({ action, row });
    try {
      if (action === 'members') { setBusy(true); const response = await fetch('/api/manage/composer'); if (!response.ok) throw new Error('Contacts unavailable'); setChoices(((await response.json()) as ComposerData).contacts); }
      if (action === 'activity') { setBusy(true); const response = await fetch('/api/manage/activity?id=' + row?.id); if (!response.ok) throw new Error('Activity unavailable'); setActivity(await response.json()); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to load'); } finally { setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!dialog) return; setBusy(true); setError('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const row = dialog.row, action = dialog.action;
      if (module === 'contacts' && ['edit','new'].includes(action)) {
        const names = new FormData(event.currentTarget).getAll('customName').map(value => String(value).trim());
        if (new Set(names).size !== names.length) throw new Error('Give each field a unique name');
      }
      let body: Record<string, unknown> = { ...fields, action, ...(row ? { id: row.id, revision: row.revision } : {}) };
      if (action === 'segment' && module === 'contacts') {
        body = { action: fields.operation, id: fields.listId, contactIds: selected };
      } else if (module === 'contacts' && action === 'unsubscribe') {
        body = { action, id: row?.id, email: row?.normalizedEmail, evidence: fields.evidence, confirm: true };
      } else if (module === 'contacts') body = action === 'archive' ? { action, ids: row ? [row.id] : selected, confirm: true } : { ...body, action: 'save', attributes: JSON.parse(String(fields.attributes || '{}')) };
      if (module === 'lists') body = action === 'members' ? { action: fields.operation, id: row?.id, contactIds: new FormData(event.currentTarget).getAll('contactIds') } : { ...body, action: action === 'new' ? 'create' : action, confirm: action === 'delete' };
      if (module === 'campaigns') body = { ...body, confirm: true };
      if (module === 'automation') body = { action: 'toggle', id: row?.id, active: !row?.active, confirm: true };
      if (module === 'suppression') body = { ...fields, confirm: true };
      if (module === 'inbox') body = { action: 'read', id: row?.id, read: !row?.readAt };
      delete body.customName;
      if (module === 'contacts' && action === 'archive' && !row && !selected.length) throw new Error('Select contacts to archive');
      const result = await mutate(body, action === 'segment' ? 'lists' : module); setDialog(undefined); setSelected([]); setNotice('Saved successfully.'); router.refresh();
      if (module === 'campaigns' && action === 'duplicate') router.push(`/app/campaigns/${result.id}/edit`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Operation unavailable'); } finally { setBusy(false); }
  }
  const row = dialog?.row, action = dialog?.action;
  const confirm = ['archive','delete','pause','resume','cancel','duplicate','toggle','read'].includes(action || '');
  return <><div className="rf-manage-row"><div className="rf-manage-actions">{['contacts','lists'].includes(module) && <button className="rf-dash-button" onClick={() => void open('new')}>Add {module === 'contacts' ? 'contact' : 'list'}</button>}{module === 'contacts' && selected.length > 0 && !!lists.length &&
    <button className="rf-dash-button rf-dash-button-secondary" onClick={() => void open('segment')}>Manage lists for {selected.length} selected</button>}
    {module === 'contacts' && selected.length > 0 && <button className="rf-dash-button rf-dash-button-secondary" onClick={() => void open('archive')}>Archive {selected.length} selected</button>}{module === 'suppression' && manager && <button className="rf-dash-button" onClick={() => void open('new')}>Manually suppress</button>}</div><span className="rf-dash-muted">{data.total} records</span></div>{notice && <p role="status" className="rf-dash-notice">{notice}</p>}{error && !dialog && <p role="alert" className="rf-manage-error">{error}</p>}
  <section className="rf-dash-panel">{data.rows.length ? <div className="rf-dash-table-scroll"><table><caption className="sr-only">Workspace {module} management records</caption><thead><tr>{module === 'contacts' && <th scope="col"><input type="checkbox" aria-label="Select this contact page" disabled={data.rows.every(r => !!r.archivedAt)} checked={selected.length > 0 && data.rows.every(r => r.archivedAt || selected.includes(r.id))} onChange={e => setSelected(e.target.checked ? data.rows.filter(r => !r.archivedAt).map(r => r.id) : [])} /></th>}{columns[module].map(label => <th key={label} scope="col">{label}</th>)}<th scope="col">Actions</th></tr></thead><tbody>{data.rows.map(item => <tr key={item.id}>{module === 'contacts' && <td><input type="checkbox" aria-label={`Select ${item.email}`} disabled={!!item.archivedAt} checked={selected.includes(item.id)} onChange={e => setSelected(e.target.checked ? [...selected,item.id] : selected.filter(id => id !== item.id))} /></td>}{values(module,item).map((value, i) => <td key={i}>{i === 0 && module === 'campaigns' ? <Link href={`/app/campaigns/${item.id}`} className="rf-dash-text-link">{value}</Link> : value || '—'}</td>)}<td><div className="rf-manage-actions">
  {module === 'campaigns' && <><Link href={`/app/campaigns/${item.id}`}>View</Link>{edit && item.status === 'DRAFT' && !item.archivedAt && <><Link href={`/app/campaigns/${item.id}/edit`}>Edit</Link><Link href={`/app/campaigns/${item.id}/edit?design=true`}>Design</Link></>}{send && <button onClick={() => void open('duplicate',item)}>Duplicate</button>}{send && !item.archivedAt && <>{['RUNNING','SCHEDULED'].includes(String(item.status)) && <button onClick={() => void open('pause',item)}>Pause</button>}{item.status === 'PAUSED' && <button onClick={() => void open('resume',item)}>Resume</button>}{['DRAFT','RUNNING','SCHEDULED','PAUSED'].includes(String(item.status)) && <button onClick={() => void open('cancel',item)}>Cancel</button>}{['DRAFT','COMPLETED','CANCELLED','FAILED'].includes(String(item.status)) && <button onClick={() => void open('archive',item)}>Archive</button>}</>}</>}
  {module === 'contacts' && <>{!item.archivedAt && <button onClick={() => void open('edit',item)}>Edit</button>}<button onClick={() => void open('activity',item)}>Profile</button>
    {manager && item.suppression === 'Not suppressed' && <button onClick={() => void open('unsubscribe', item)}>Unsubscribe</button>}{!item.archivedAt && <button onClick={() => void open('archive',item)}>Archive</button>}</>}
  {module === 'lists' && <><Link href={`/app/contacts?list=${item.id}`}>Members</Link><button onClick={() => void open('rename',item)}>Rename</button><button onClick={() => void open('members',item)}>Add/remove</button><button onClick={() => void open('delete',item)}>Delete list</button></>}
  {module === 'automation' && <><Link href={`/app/campaigns/${String(nested(item,'campaign').id)}`}>Execution history</Link>{nested(item,'campaign').status === 'DRAFT' && <Link href={`/app/campaigns/${String(nested(item,'campaign').id)}/edit`}>Edit steps</Link>}{!['CANCELLED','COMPLETED','FAILED'].includes(String(nested(item,'campaign').status)) && <button onClick={() => void open('toggle',item)}>{item.active ? 'Pause step' : 'Enable step'}</button>}</>}
  {module === 'inbox' && <><Link href={`/app/inbox?contact=${String(nested(item,'campaignRecipient').contactId)}`}>Conversation events</Link><Link href={`/app/campaigns/${String(nested(nested(item,'campaignRecipient'),'campaign').id)}`}>Campaign</Link><button onClick={() => void open('read',item)}>{item.readAt ? 'Mark unread' : 'Mark read'}</button></>}
  {module === 'suppression' && <span className="rf-dash-muted">Protected · no removal</span>}
  </div></td></tr>)}</tbody></table></div> : <EmptyState title={`No ${module} in this view`} description="Create a record or adjust your filters. Only your authorised workspace data appears here." />}</section>
  <Dialog open={!!dialog} onOpenChange={open => { if (!open && !busy) setDialog(undefined); }}><DialogContent className="rf-manage-dialog"><DialogTitle>{action === 'segment' ? 'Change list membership' : action === 'activity' ? 'Contact profile' : action === 'unsubscribe' ? 'Record unsubscribe' : action === 'new' ? `Add ${module}` : `${action || ''} ${module}`}</DialogTitle><DialogDescription>{action === 'activity' ? 'Workspace contact information and the latest 100 events.' : confirm ? 'Review this operation before confirming. Already accepted or in-flight emails cannot be recalled. Historical delivery records and suppressions are retained.' : 'All changes apply only to your current workspace. Saving does not send email.'}</DialogDescription>{error && <p role="alert" className="rf-manage-error">{error}</p>}
  {action === 'preview' ? <EmailPreview html={stringField(row || {},'htmlBody')} subject={stringField(row || {},'subject')} /> : action === 'activity' && row ? <div>
    <ContactProfile row={row} />
    <h3>Recent activity</h3>
    {busy ? <p role="status">Loading activity...</p> : !error && !activity.length && <p>No recorded email events.</p>}{activity.map((event, i) => <p key={i}>{String(event.type)} · {new Date(String(event.occurredAt)).toLocaleString()} · {stringField(nested(nested(event,'campaignRecipient'),'campaign'),'name')}</p>)}</div> : <><form id="management-record-form" onSubmit={save} className="rf-manage-form">
  {action === 'unsubscribe' && <><p>Record an unsubscribe request for <strong>{String(row?.email)}</strong>. This blocks future outreach to this address across the workspace.</p>
    <label>Request source or evidence<textarea name="evidence" maxLength={1000} required /></label></>}
  {action === 'segment' && <>
    <p>{selected.length} contacts selected</p>
    <label>Change membership<select name="operation">
      <option value="add">Add selected contacts</option>
      <option value="remove">Remove selected contacts</option>
    </select></label>
    <label>Contact list<select name="listId" required defaultValue="">
      <option value="">Select list</option>
      {lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
    </select></label>
  </>}
  {!confirm && !['unsubscribe','segment'].includes(action || '') && module === 'contacts' && <>{['firstName','lastName','email','company','jobTitle','phone','tags'].map(key => <label key={key}>{({ firstName:'First name',lastName:'Last name',email:'Email',company:'Company',jobTitle:'Job title',phone:'Phone (optional)',tags:'Tags (comma separated)' })[key]}<input name={key} type={key === 'email' ? 'email' : 'text'} required={key === 'email'} defaultValue={key === 'tags' && Array.isArray(row?.tags) ? row.tags.join(', ') : stringField(row || {},key)} maxLength={key === 'tags' ? 1000 : 320} /></label>)}<CustomFields row={row} /></>}
  {!confirm && module === 'lists' && (action === 'members' ? <><label>Operation<select name="operation"><option value="add">Add selected contacts</option><option value="remove">Remove selected contacts</option></select></label><fieldset className="rf-manage-selection"><legend>Contacts</legend>{choices.map(c => <label className="rf-manage-check" key={c.id}><input type="checkbox" name="contactIds" value={c.id} />{c.email}</label>)}</fieldset></> : <><label>List name<input name="name" required defaultValue={stringField(row || {},'name')} maxLength={200} /></label>{action === 'new' && <label>Description<textarea name="description" maxLength={1000} /></label>}</>)}
  {module === 'suppression' && <><label>Email<input type="email" name="email" required /></label><label>Reason / evidence<textarea name="evidence" required maxLength={1000} /></label><p>Existing active unsubscribe, bounce or complaint reasons are preserved. This interface cannot restore subscriptions.</p></>}
  </form><button type="submit" form="management-record-form" className="rf-dash-button" disabled={busy}>{busy ? 'Saving…' : action === 'unsubscribe' ? 'Confirm unsubscribe' : confirm ? 'Confirm operation' : 'Save'}</button></>}
  </DialogContent></Dialog></>;
}
