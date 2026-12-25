import { redirect } from 'next/navigation';
import { dashboardContext } from '@/lib/dashboard/context';
import { getAuthMode } from '@/lib/auth/mode';
import { billingDashboard } from '@/lib/billing/dashboard';
import { Billing } from './Billing';
import './billing.css';

export default async function Page({searchParams}:{searchParams:Promise<{plan?:string;cycle?:string;result?:string}>}) {
  const ctx=await dashboardContext('billing:read');
  if (!ctx || getAuthMode()!=='users') redirect('/app');
  const query=await searchParams;
  const data=await billingDashboard(ctx);
  return <Billing key={ctx.workspaceId+data.version+ctx.role} data={data} selected={query.plan}
    initial={query.cycle==='annual'?'annual':query.cycle==='monthly'?'monthly':data.cycle==='annual'?'annual':'monthly'}
    returned={query.result==='success' || query.result==='returned'}/>;
}
