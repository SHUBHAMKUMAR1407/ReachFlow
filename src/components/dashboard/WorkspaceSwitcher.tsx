'use client';
import Image from 'next/image';
import { roleName } from '@/lib/auth/permissions';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useWizardStore } from '@/store/wizardStore';
import type { DashboardShellState } from '@/lib/dashboard/types';

export function WorkspaceSwitcher({ state }: { state: DashboardShellState }) {
  const router = useRouter();
  const selectId = useId();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function switchWorkspace(workspaceId: string) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'switch', workspaceId }) });
      if (!response.ok) throw new Error('Workspace could not be switched. Sign in again if needed.');
      useWizardStore.setState(useWizardStore.getInitialState(), true);
      router.replace('/app'); router.refresh();
    } catch { setError('Workspace could not be switched. Please try again.'); }
    finally { setBusy(false); }
  }
  return <div className="rf-dash-workspace"><span className="rf-dash-workspace-icon" aria-hidden="true" style={{background:state.branding?.color}}>{state.branding?.logo ? <Image unoptimized alt="" width={30} height={30} src={state.branding.logo}/> : state.workspaceName.slice(0, 1).toUpperCase()}</span><div className="rf-dash-workspace-label"><label htmlFor={selectId}>Workspace</label>{state.userMode ? <select id={selectId} value={state.workspaceId || ''} disabled={busy} onChange={event => void switchWorkspace(event.target.value)}>{state.workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select> : <p>{state.workspaceName}</p>}<small>{busy ? 'Switching...' : [state.branding?.brand, roleName(state.role)].filter(Boolean).join(' ? ')}</small>{error && <p role="alert" className="rf-dash-switch-error">{error}</p>}</div></div>;
}

