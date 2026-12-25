import { redirect } from 'next/navigation';
import { getAuthMode } from '@/lib/auth/mode';
import { teamData } from '@/lib/auth/workspaces';
import { dashboardContext } from '@/lib/dashboard/context';
import { Team } from './Team';
import './team.css';

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await dashboardContext('members:manage');
  if (!ctx || getAuthMode() !== 'users') redirect('/app');
  const q = (await searchParams).q;
  const search = typeof q === 'string' ? q.slice(0,100) : '';
  const data = await teamData(ctx, search);
  return <Team key={ctx.workspaceId + ctx.role + search} role={ctx.role} workspaceId={ctx.workspaceId} search={search} data={data}/>;
}
