import { dashboardContext, publicConfig, readPage } from '@/data/api';
import { redirect } from 'next/navigation';
import { Billing } from './Billing';
import './billing.css';

export default async function Page({searchParams}:{searchParams:Promise<{plan?:string;cycle?:string;result?:string}>}) {
  const ctx=await dashboardContext('billing:read');
  if (!ctx || (await publicConfig()).mode!=='users') redirect('/app');
  const query=await searchParams;
  const data=await readPage('billing');
  return <Billing key={ctx.workspaceId+data.version+ctx.role} data={data} selected={query.plan}
    initial={query.cycle==='annual'?'annual':query.cycle==='monthly'?'monthly':data.cycle==='annual'?'annual':'monthly'}
    returned={query.result==='success' || query.result==='returned'}/>;
}
