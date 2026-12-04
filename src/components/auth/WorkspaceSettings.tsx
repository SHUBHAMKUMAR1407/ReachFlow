'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth/client';
import { useWizardStore } from '@/store/wizardStore';

interface Membership { id: string; name: string; role: 'OWNER' | 'ADMIN' | 'MEMBER'; preferences: { timezone?: string } }
interface Member { id: string; userId: string; role: 'OWNER' | 'ADMIN' | 'MEMBER'; user: { name: string | null; email: string } }
interface WorkspaceData { memberships: Membership[]; activeWorkspaceId: string | null; members: Member[] }
interface AccountData { user: { id: string; name: string | null; email: string; image: string | null }; sessions: { id: string; createdAt: string; expiresAt: string; userAgent: string | null; current: boolean }[] }

export function WorkspaceSettings() {
  const router = useRouter();
  const [data, setData] = useState<WorkspaceData>(), [account, setAccount] = useState<AccountData>();
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const load = useCallback(async () => {
    const [workspaces, profile] = await Promise.all([fetch('/api/workspaces'), fetch('/api/account')]);
    if (!workspaces.ok || !profile.ok) throw new Error('Sign in again to manage your workspace.');
    setData(await workspaces.json()); setAccount(await profile.json());
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([fetch('/api/workspaces'), fetch('/api/account')]).then(async ([workspaces, profile]) => {
      if (!workspaces.ok || !profile.ok) throw new Error('Sign in again to manage your workspace.');
      const [workspaceData, accountData] = await Promise.all([workspaces.json(), profile.json()]);
      if (active) { setData(workspaceData); setAccount(accountData); }
    }).catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'Unable to load settings'); });
    return () => { active = false; };
  }, []);
  async function action(body: Record<string, string>, endpoint = '/api/workspaces') {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, password }) });
      if (!response.ok) throw new Error(response.status === 429 ? 'Too many requests. Please try later.' : 'Change could not be completed. Check your permissions and current password.');
      if (body.action === 'switch') useWizardStore.setState(useWizardStore.getInitialState(), true);
      setNotice('Saved successfully.'); setPassword(''); await load();
    } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Unable to save changes'); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>, actionName: string, endpoint?: string) {
    event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const fields: Record<string, string> = { action: actionName };
    for (const [key, value] of Object.entries(values)) if (typeof value === 'string') fields[key] = value;
    void action(fields, endpoint);
  }
  const active = data?.memberships.find(item => item.id === data.activeWorkspaceId);
  const manager = active?.role === 'OWNER' || active?.role === 'ADMIN';
  return <main className="min-h-screen bg-[#F8FAFC] px-4 py-8 text-[#0F172A] sm:px-8"><div className="mx-auto max-w-5xl">
    <header className="mb-8 flex flex-wrap items-center justify-between gap-4"><Link href="/" className="text-xl font-semibold text-[#4F46E5]">ReachFlow</Link><div className="flex gap-5 text-sm"><Link href="/" className="text-indigo-600 hover:underline">Open campaign editor</Link><button disabled={busy} onClick={async () => { await authClient.signOut(); useWizardStore.setState(useWizardStore.getInitialState(), true); router.replace('/login'); router.refresh(); }} className="text-slate-600 hover:underline">Sign out</button></div></header>
    <h1 className="text-3xl font-semibold tracking-tight">Your workspace</h1><p className="mt-2 text-slate-500">Manage your team, profile, and account security.</p>
    {error && <p role="alert" className="my-5 rounded-lg bg-red-50 p-4 text-red-700">{error}</p>}{notice && <p role="status" className="my-5 rounded-lg bg-emerald-50 p-4 text-emerald-800">{notice}</p>}
    <div className="mt-7 grid gap-6 lg:grid-cols-2">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><h2 className="mb-5 text-lg font-semibold">Workspaces</h2>
        <label htmlFor="workspace" className="mb-2 block text-sm">Active workspace</label><select id="workspace" className="rf-auth-input" disabled={busy} value={data?.activeWorkspaceId || ''} onChange={event => void action({ action: 'switch', workspaceId: event.target.value })}><option value="" disabled>Select a workspace</option>{data?.memberships.map(item => <option key={item.id} value={item.id}>{item.name} · {item.role.toLowerCase()}</option>)}</select>
        <form className="mt-5 space-y-3" onSubmit={event => submit(event, 'create')}><label htmlFor="new-workspace" className="text-sm">Create another workspace</label><input id="new-workspace" name="name" required maxLength={100} className="rf-auth-input" /><button disabled={busy} className="rf-auth-button">Create workspace</button></form>
        {manager && <><form className="mt-7 space-y-3" onSubmit={event => submit(event, 'rename')}><label htmlFor="rename" className="text-sm">Rename active workspace</label><input id="rename" name="name" required maxLength={100} placeholder={active?.name} className="rf-auth-input" /><button disabled={busy} className="rf-auth-button">Save name</button></form><form className="mt-5 space-y-3" onSubmit={event => submit(event, 'preferences')}><label htmlFor="timezone" className="text-sm">Workspace timezone (IANA)</label><input id="timezone" name="timezone" placeholder={active?.preferences.timezone || 'UTC'} required className="rf-auth-input" /><button disabled={busy} className="rf-auth-button">Save preferences</button></form></>}
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><h2 className="mb-5 text-lg font-semibold">Profile</h2><p className="mb-4 text-sm text-slate-500">{account?.user.email}</p><form className="space-y-3" onSubmit={event => submit(event, 'profile', '/api/account')}><label htmlFor="profile-name" className="text-sm">Full name</label><input key={account?.user.name || 'name'} id="profile-name" name="name" required maxLength={100} defaultValue={account?.user.name || ''} className="rf-auth-input" /><label htmlFor="profile-image" className="text-sm">Profile image URL (HTTPS)</label><input key={account?.user.image || 'image'} id="profile-image" name="image" type="url" defaultValue={account?.user.image || ''} className="rf-auth-input" /><button disabled={busy} className="rf-auth-button">Save profile</button></form>
        <h3 className="mb-3 mt-7 font-medium">Sensitive changes</h3><label htmlFor="current-password" className="text-sm">Current password</label><input id="current-password" type="password" autoComplete="current-password" value={password} maxLength={128} onChange={event => setPassword(event.target.value)} className="rf-auth-input mt-2" /><p className="mt-2 text-xs text-slate-500">Required for invitations, team access changes and session revocation. Sign in again if your session is older than 15 minutes; Google-only accounts use this recent sign-in check.</p>
        <form className="mt-5 space-y-3" onSubmit={async event => {
          event.preventDefault(); setBusy(true); setError(''); const form = new FormData(event.currentTarget);
          try { const result = await authClient.changePassword({ currentPassword: password, newPassword: String(form.get('newPassword') || ''), revokeOtherSessions: true }); if (result.error) throw new Error('Password change failed. Check your current password.'); setNotice('Password changed; other sessions revoked.'); setPassword(''); await load(); }
          catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Unable to change password'); } finally { setBusy(false); }
        }}><label htmlFor="new-password" className="text-sm">New password (at least 12 characters)</label><input id="new-password" name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} className="rf-auth-input" /><button disabled={busy} className="rf-auth-button">Change password</button></form>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><h2 className="mb-4 text-lg font-semibold">Team members</h2><ul className="divide-y divide-slate-100">{data?.members.map(member => <li key={member.id} className="py-4"><p className="text-sm font-medium">{member.user.name || member.user.email}</p><p className="mt-1 text-xs text-slate-500">{member.user.email} · {member.role.toLowerCase()}</p>{manager && member.userId !== account?.user.id && member.role !== 'OWNER' && <div className="mt-3 flex flex-wrap gap-3 text-sm">{active?.role === 'OWNER' && <><button disabled={busy} className="text-indigo-600 hover:underline" onClick={() => void action({ action: 'member', memberId: member.id, role: member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN' })}>{member.role === 'ADMIN' ? 'Make member' : 'Make admin'}</button><button disabled={busy} className="text-indigo-600 hover:underline" onClick={() => { if (window.confirm('Transfer ownership to this verified team member? You will become an admin.')) void action({ action: 'transfer', memberId: member.id }); }}>Transfer ownership</button></>}<button disabled={busy} className="text-red-700 hover:underline" onClick={() => { if (window.confirm('Remove this member’s workspace access?')) void action({ action: 'member', memberId: member.id, role: 'REMOVE' }); }}>Remove</button></div>}</li>)}</ul>
        {manager && <form className="mt-5 space-y-3" onSubmit={event => submit(event, 'invite')}><label htmlFor="invite-email" className="text-sm">Invite by email</label><input id="invite-email" name="email" type="email" required className="rf-auth-input" /><label htmlFor="invite-role" className="sr-only">Invitation role</label><select id="invite-role" name="role" className="rf-auth-input"><option value="MEMBER">Member</option>{active?.role === 'OWNER' && <option value="ADMIN">Admin</option>}</select><button disabled={busy} className="rf-auth-button">Send secure invitation</button></form>}
        <button disabled={busy} className="mt-5 text-sm text-indigo-600 hover:underline" onClick={() => { const token = new URL(window.location.href).searchParams.get('invitation'); if (token) void action({ action: 'accept', token }); else setError('Open the invitation link sent to your verified email address.'); }}>Accept email invitation</button>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><h2 className="mb-4 text-lg font-semibold">Active sessions</h2><ul className="divide-y divide-slate-100">{account?.sessions.map(session => <li key={session.id} className="py-4 text-sm"><p className="break-words">{session.userAgent?.slice(0, 100) || 'Unknown device'}{session.current ? ' · This session' : ''}</p><p className="my-2 text-xs text-slate-500">Expires {new Date(session.expiresAt).toLocaleDateString()}</p><button disabled={busy} onClick={() => void action({ action: 'revoke', sessionId: session.id }, '/api/account')} className="text-red-700 hover:underline">Revoke session</button></li>)}</ul></section>
    </div>
  </div></main>;
}
