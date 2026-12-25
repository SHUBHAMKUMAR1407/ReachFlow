'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, LogOut, Settings2 } from 'lucide-react';
import { authClient } from '@/lib/auth/client';
import { useWizardStore } from '@/store/wizardStore';
import type { DashboardShellState } from '@/lib/dashboard/types';

export function UserMenu({ state }: { state: DashboardShellState }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function logout() {
    setBusy(true); setError('');
    try {
      const response = await authClient.signOut();
      if (response.error) throw new Error('Logout unavailable');
      useWizardStore.setState(useWizardStore.getInitialState(), true);
      router.replace('/login'); router.refresh();
    } catch { setError('Could not sign out. Please try again.'); setBusy(false); }
  }
  return <details className="rf-dash-user-menu" onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}><summary aria-label={`Account menu for ${state.name}`}><span className="rf-dash-avatar">{state.name.split(' ').map(word => word[0]).join('').slice(0, 2).toUpperCase()}</span><span className="rf-dash-user-name">{state.name}</span><ChevronDown size={13} aria-hidden="true" /></summary><div className="rf-dash-user-popover"><p>{state.name}</p><small>{state.email || 'Legacy operator access'}</small><Link href="/app/settings"><Settings2 size={15} aria-hidden="true" />Account settings</Link>{state.userMode ? <button onClick={logout} disabled={busy}><LogOut size={15} aria-hidden="true" />{busy ? 'Signing out...' : 'Sign out'}</button> : <p className="rf-dash-operator-note">Basic authentication is managed by your browser. No session logout is available in operator mode.</p>}{error && <p role="alert">{error}</p>}</div></details>;
}
