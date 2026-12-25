import { permitted } from '@/lib/auth/permissions';
import { ManagementPage } from '@/components/management/ManagementPage';
import { dashboardContext } from '@/lib/dashboard/context';
import { workflowDashboard } from '@/lib/management/workflows';
import { Workflows } from '@/components/management/Workflows';
import { ManagementError, integer } from '@/lib/management/validation';
import Link from 'next/link';

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const ctx=await dashboardContext('automation:read'), params=await searchParams;
  if (ctx && (params.view==='rules' || params.flow) && !permitted(ctx.role,'automation:write')) return <p>Workflow editing requires a manager.</p>;
  if (!ctx || params.view==='rules') return <ManagementPage module="automation" searchParams={searchParams}/>;
  let data;
  try {
    data=await workflowDashboard(ctx,typeof params.flow==='string'?params.flow:undefined,
      integer(Number(params.page||1),1,100000));
  } catch (error) {
    if (!(error instanceof ManagementError)) throw error;
    return <section className="rf-dash-notice"><p role="alert">{error.message}</p><Link href="/app/automation">All workflows</Link></section>;
  }
  return <Workflows key={[ctx.workspaceId,params.flow,data.detail?.plan.revision,data.page].join(':')} data={data}/>;
}
