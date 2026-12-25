'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ContentEditor } from './ContentEditor';
import { initialDesign, serialize, layout, piece, type EditorValue } from '@/lib/management/design';
import { EmailPreview } from './EmailPreview';
import type { ComposerData, DraftTest } from '@/lib/management/types';
const steps = ['Details','Sender','Audience','Design','Follow-ups','Validate','Launch'];
type Rule = { subject: string; htmlBody: string; delaySeconds: number; active: boolean };
export function CampaignComposer({ data, designFirst=false, source }: { data: ComposerData; designFirst?:boolean; source?:ComposerData['templates'][number] }) {
  const router = useRouter(), prior = data.campaign;
  const [step, setStep] = useState(designFirst ? 4 : 1), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [starter] = useState(() => source ? serialize(initialDesign(source.subject,source.htmlBody,source.editorBlocks)) : serialize({ subject:'', layout, pieces:[
    { ...piece('heading','intro'), content:'Hello {{firstName}},', padding:24 },
    { ...piece('text','message'), content:'Start a meaningful conversation.', padding:24 },
  ] }));
  const [draft, setDraft] = useState({ id: prior?.id, revision: prior?.revision, name: prior?.name || source?.name || '', subject: prior?.subject || starter.subject, htmlContent: prior?.htmlContent ?? starter.html,
    emailAccountId: prior ? prior.emailAccountId || '' : data.accounts[0]?.id || '', contactIds: prior?.recipients.map(r => r.contactId) || [] as string[], listIds: [] as string[], trackingEnabled: prior?.trackingEnabled ?? true, editorBlocks: prior?.editorBlocks ?? starter.blocks });
  const [changes,setChanges] = useState(0), [savedChanges,setSavedChanges] = useState(0);
  const [saving,setSaving] = useState(false), [saveError,setSaveError] = useState('');
  const writing = useRef(false);
  function editContent(value:EditorValue) {
    setDraft(current => ({...current,subject:value.subject,htmlContent:value.html,editorBlocks:value.blocks}));
    setSaveError(''); setChanges(count => count+1); setConfirmed(false);
  }
  const [rules, setRules] = useState<Rule[]>(prior?.followUpRules.map(r => ({ subject: r.subject || '', htmlBody: r.htmlBody || '', delaySeconds: r.delaySeconds, active: r.active })) || []);
  const [schedule, setSchedule] = useState(''), [confirmed, setConfirmed] = useState(false);
  const [test, setTest] = useState<DraftTest>();
  async function testDraft() {
    setBusy(true);
    setError('');
    setNotice('');
    setTest(undefined);
    try {
      const response = await fetch('/api/manage/campaigns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, rules, action: 'test' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Test unavailable');
      setTest(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Test unavailable');
    } finally { setBusy(false); }
  }
  const save = useCallback(async () => {
    if (writing.current) throw new Error('A save is already in progress');
    writing.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const response = await fetch('/api/manage/campaigns', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...draft,rules,action:'save'}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Draft could not be saved');
      const saved = { id:String(result.id), revision:Number(result.revision) };
      // A newer keystroke can arrive while the previous snapshot is being written.
      setDraft(latest => ({...latest,...saved}));
      setSavedChanges(changes);
      if (!draft.id && window.location.pathname === '/app/campaigns/new') {
        // Keep the live editor mounted and reopen this revision on a full reload.
        window.history.replaceState(null,'','/app/campaigns/'+saved.id+'/edit?design=true');
      }
      setNotice('Draft saved / ' + result.recipients + ' unique recipients');
      return saved;
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : 'Draft unavailable';
      setSaveError(reason);
      throw new Error(reason);
    } finally { writing.current = false; setSaving(false); }
  },[draft,rules,changes]);
  const dirty = changes !== savedChanges;
  useEffect(() => {
    if (!dirty || saving || busy || saveError) return;
    const timer = setTimeout(() => void save().catch(() => {}), 1600);
    return () => clearTimeout(timer);
  },[dirty,saving,busy,saveError,save]);
  useEffect(() => {
    if (!dirty && !saving) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault(); event.returnValue = '';
    }
    window.addEventListener('beforeunload',warn);
    return () => window.removeEventListener('beforeunload',warn);
  },[dirty,saving]);
  async function perform(launch: boolean) {
    if (writing.current) return;
    if (launch && (!confirmed || !draft.emailAccountId)) return setError('Review the sender and confirm before launch');
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await save();
      if (launch) {
        const response = await fetch('/api/manage/campaigns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: saved.id, revision: saved.revision, action: schedule ? 'schedule' : 'launch', confirm: schedule ? 'SCHEDULE' : 'SEND', ...(schedule ? { scheduledAt: new Date(schedule).toISOString() } : {}) }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Launch blocked'); router.push(`/app/campaigns/${saved.id}`); router.refresh();
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Operation unavailable'); } finally { setBusy(false); }
  }
  function next() {
    setTest(undefined);
    const current = draft; setError('');
    if (step === 1 && !current.name.trim()) return setError('Give this campaign a name');
    if (step === 3 && !current.contactIds.length && !current.listIds.length) return setError('Select contacts or lists');
    if (step === 4 && (!current.subject.trim() || !current.htmlContent.trim())) return setError('Subject and content are required');
    setDraft(current); setConfirmed(false); setStep(data.canSend === false ? 4 : Math.min(7, step + 1));
  }
  return <div className="rf-manage-composer"><nav aria-label="Campaign creation progress"><ol className="rf-manage-steps">{steps.map((label, i) => data.canSend === false && ![0,3].includes(i) ? null : <li key={label} aria-current={step === i + 1 ? 'step' : undefined}><span>{data.canSend === false && i === 3 ? 2 : i + 1}</span>{label}</li>)}</ol></nav><div className="rf-manage-row"><p className="rf-dash-muted">{draft.id ? 'Draft / revision ' + draft.revision : 'New draft'}
      {draft.id && !prior && <Link className="rf-dash-text-link" href={'/app/campaigns/'+draft.id+'/edit'}> Reopen saved draft</Link>}</p><button className="rf-dash-button rf-dash-button-secondary" disabled={busy || saving} onClick={() => void perform(false)}>Save draft</button></div>{error && <p role="alert" className="rf-manage-error">{error}</p>}{notice && <p role="status" className="rf-dash-notice">{notice}</p>}{step !== 4 && saveError && !error && <p role="alert" className="rf-manage-error">{saveError}</p>}
    <section className={step === 4 ? 'rfb-host' : 'rf-dash-panel rf-manage-form'}>
    {step === 1 && <><h2>Campaign details</h2><label>Campaign name<input value={draft.name} maxLength={200} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label><p>Saving and previewing never send email.</p>
      <button type="button" className="rf-dash-text-link" disabled={!draft.name.trim() || busy || saving}
        onClick={() => { setError(''); setConfirmed(false); setStep(4); }}>Start with email design</button></>}
    {step === 2 && <><h2>Choose your sender</h2>
      <p>You can save a draft and run test mode without connecting a sender.</p><label>Active workspace email account<select value={draft.emailAccountId} onChange={e => setDraft({ ...draft, emailAccountId: e.target.value })}><option value="">Select sender</option>{data.accounts.map(account => <option key={account.id} value={account.id}>{account.fromEmail} · {account.provider}</option>)}</select></label><p>Verified workspace senders appear here, with the default first.</p><Link className="rf-dash-text-link" href="/app/settings/sending">Manage sending accounts and domains</Link></>}
    {step === 3 && <><h2>Choose your audience</h2><p>Contacts and lists are deduplicated when saved. Maximum 1,000 contacts. List selection is snapshotted into the draft, not a live sending audience.</p><div className="rf-manage-two"><fieldset><legend>Contact lists</legend>{data.lists.map(list => <label className="rf-manage-check" key={list.id}><input type="checkbox" checked={draft.listIds.includes(list.id)} onChange={e => setDraft({ ...draft, listIds: e.target.checked ? [...draft.listIds, list.id] : draft.listIds.filter(id => id !== list.id) })} />{list.name}</label>)}</fieldset><fieldset className="rf-manage-selection"><legend>Contacts ({draft.contactIds.length} selected)</legend>{data.contacts.map(contact => <label className="rf-manage-check" key={contact.id}><input type="checkbox" checked={draft.contactIds.includes(contact.id)} onChange={e => setDraft({ ...draft, contactIds: e.target.checked ? [...draft.contactIds, contact.id] : draft.contactIds.filter(id => id !== contact.id) })} />{contact.email}</label>)}</fieldset></div><Link href="/app/contacts" className="rf-dash-text-link">Manage or import contacts</Link></>}
    {step === 4 && <ContentEditor subject={draft.subject} html={draft.htmlContent} blocks={draft.editorBlocks}
      fields={data.fields} templates={data.templates} onChange={editContent}
      busy={busy || saving} status={saving ? 'Saving...' : saveError ? 'Save failed' : dirty ? 'Unsaved edits' : draft.id ? 'Saved' : 'New draft'}
      error={saveError} onSave={() => void perform(false)}
      onNext={() => {
        if (data.canSend === false) { void perform(false); return; }
        if (!draft.contactIds.length && !draft.listIds.length) {
          setError('Choose an audience before continuing.'); setStep(3);
        } else if (!saveError) next();
      }} onBack={() => setStep(data.canSend === false ? 1 : 3)} />}
    {step === 5 && <><h2>Tracking and follow-ups</h2><label className="rf-manage-check"><input type="checkbox" checked={draft.trackingEnabled} onChange={e => setDraft({ ...draft, trackingEnabled: e.target.checked })} />Enable signed open and click tracking</label><p>Unsubscribe links and suppression checks are always enabled. Steps stop on detected replies, suppression or archived contacts. Delays run from the previous accepted step.</p>{rules.map((rule, i) => <fieldset key={i}><legend>Follow-up {i + 1}</legend><label>Delay after previous message (hours)<input type="number" min={1} max={720} value={rule.delaySeconds / 3600} onChange={e => setRules(rules.map((r, n) => n === i ? { ...r, delaySeconds: Number(e.target.value) * 3600 } : r))} /></label><label>Subject<input value={rule.subject} onChange={e => setRules(rules.map((r, n) => n === i ? { ...r, subject: e.target.value } : r))} maxLength={300} /></label><label>Approved HTML<textarea value={rule.htmlBody} onChange={e => setRules(rules.map((r, n) => n === i ? { ...r, htmlBody: e.target.value } : r))} /></label><EmailPreview html={rule.htmlBody} subject={rule.subject} /><button type="button" className="rf-dash-text-link" onClick={() => setRules(rules.filter((_, n) => n !== i))}>Remove draft step</button></fieldset>)}{rules.length < 5 && <button className="rf-dash-button rf-dash-button-secondary" onClick={() => setRules([...rules, { subject: 'Following up', htmlBody: '<p>Hello {{firstName}},</p><p>Following up on my earlier note.</p>', delaySeconds: 86400, active: true }])}>Add follow-up step</button>}<p>Generate content in the design editor, review it, and paste approved HTML into these editable steps. Managed campaigns never rewrite content automatically during delivery.</p></>}
    {step >= 6 && <><h2>{step === 6 ? 'Review and validate' : 'Schedule or launch'}</h2><dl><dt>Sender</dt><dd>{data.accounts.find(a => a.id === draft.emailAccountId)?.fromEmail || 'Not selected'}</dd><dt>Audience</dt><dd>{draft.contactIds.length} directly selected contacts and {draft.listIds.length} selected lists; final deduplicated count appears after saving.</dd><dt>Follow-ups</dt><dd>{rules.length} steps; stop on replies and suppression.</dd></dl><EmailPreview html={draft.htmlContent} subject={draft.subject} /><p>Personalisation uses {'{{firstName}}, {{lastName}}, {{email}}, {{company}}, {{jobTitle}}'} and imported custom fields. Launch validates missing values for every eligible recipient. Provider acceptance does not guarantee inbox delivery.</p>{step === 6 && <section className="rf-manage-test">
      <h3>Test mode</h3>
      <p>Check the current audience and render a sample without saving, queueing or sending. Remote images and tracking stay blocked.</p>
      <button className="rf-dash-button rf-dash-button-secondary" disabled={busy || saving} onClick={() => void testDraft()}>
        {busy ? 'Checking audience...' : 'Run safe test'}
      </button>
      {test && <>
        <p role="status">{test.eligible} eligible / {test.suppressed} suppressed / {test.incomplete} missing values</p>
        {!test.eligible && <p className="rf-manage-error">Choose an audience with eligible recipients.</p>}
        {!!test.missing.length && <p role="alert" className="rf-manage-error">Missing fields across this audience: {test.missing.join(', ')}</p>}
        {test.email && <p>Sample for {test.email}</p>}
        {test.previews.map((preview, index) => <details key={index} open={index === 0}>
          <summary>{index ? 'Follow-up ' + index : 'Initial message'}</summary>
          <EmailPreview {...preview} />
        </details>)}
      </>}
    </section>}
    {step === 7 && !draft.emailAccountId && <p className="rf-manage-error">Go back to Sender to select an active account before queueing.</p>}
    {step === 7 && <><label>Schedule (your browser timezone; stored in UTC)<input type="datetime-local" value={schedule} onChange={e => { setConfirmed(false); setSchedule(e.target.value); }} /></label><p>Leave blank for explicit immediate queueing. A recent authenticated outbox drain is required; workers must be configured separately.</p><label className="rf-manage-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I reviewed the sender, audience, content and consent. Queue this campaign for delivery.</label><button disabled={busy || saving || !confirmed || !draft.emailAccountId} className="rf-dash-button" onClick={() => void perform(true)}>{busy ? 'Saving…' : schedule ? 'Confirm schedule' : 'Confirm and queue sending'}</button></>}</>}
    </section><div className="rf-manage-row">{step > 1 && step !== 4 && <button disabled={busy || saving} className="rf-dash-button rf-dash-button-secondary" onClick={() => { setTest(undefined); setConfirmed(false); setStep(step - 1); }}>Back</button>}{step < 7 && step !== 4 && <button className="rf-dash-button" disabled={busy || saving} onClick={next}>Continue</button>}</div></div>;
}
