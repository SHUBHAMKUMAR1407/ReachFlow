import { publicConfig, readPage, dashboardContext } from '@/data/api';
import { redirect } from 'next/navigation';
import { Team } from './Team';
import './team.css';

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await dashboardContext('members:manage');
  if (!ctx || (await publicConfig()).mode !== 'users') redirect('/app');
  const q = (await searchParams).q;
  const search = typeof q === 'string' ? q.slice(0,100) : '';
  const data = await readPage('team', { q: search });
  return <Team key={ctx.workspaceId + ctx.role + search} role={ctx.role} workspaceId={ctx.workspaceId} search={search} data={data}/>;
}
