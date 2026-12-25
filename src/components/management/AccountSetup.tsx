'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
export function AccountSetup() {
  const router = useRouter(), [provider, setProvider] = useState('SMTP'), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; setBusy(true); setMessage('');
    try {
      const values = Object.fromEntries(new FormData(form));
      const response = await fetch('/api/manage/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, port: Number(values.port), provider }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      form.reset(); setMessage('Encrypted sender saved. No connection test or email was sent.'); router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Sender unavailable'); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="rf-dash-panel rf-manage-form"><h2>Save a workspace sender</h2><p>Owner/admin permission required. SMTP host and port must be allowlisted by deployment configuration. Credentials are encrypted and never returned.</p><label>Account name<input name="name" required maxLength={200} /></label><label>Provider<select value={provider} onChange={e => setProvider(e.target.value)}><option>SMTP</option><option>SES</option></select></label>{provider === 'SMTP' ? <><label>SMTP host<input name="host" required autoComplete="off" /></label><label>Port<select name="port"><option value="587">587 · STARTTLS</option><option value="465">465 · TLS</option></select></label><label>SMTP user / sender email<input name="user" type="email" required autoComplete="off" /></label><label>SMTP password<input name="pass" type="password" required autoComplete="new-password" /></label></> : <p>SES uses the workspace identity explicitly provisioned by a deployment administrator, never an arbitrary sender address.</p>}<button className="rf-dash-button" disabled={busy}>{busy ? 'Saving…' : 'Save encrypted sender'}</button>{message && <p role="status">{message}</p>}</form>;
}
