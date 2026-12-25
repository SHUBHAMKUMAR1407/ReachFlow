import { dashboardContext, readPage, ManagementError, AuthorizationError } from '@/data/api';
import Link from 'next/link';
import { LegacyNotice, PageHeader } from '@/components/dashboard/Shared';
import { AnalyticsReport } from '@/components/dashboard/AnalyticsReport';

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const ctx=await dashboardContext('analytics:read');
  if (!ctx) return <LegacyNotice/>;
  const query=new URLSearchParams();
  for(const [key,value] of Object.entries(await searchParams)) {
    for(const item of Array.isArray(value)?value:[value]) if(item!==undefined)query.append(key,item);
  }
  let data;
  try {
    data=await readPage('report', query);
  } catch (error) {
    if (!(error instanceof ManagementError || error instanceof AuthorizationError)) throw error;
    return <><PageHeader title="Analytics" description="Report unavailable"/>
      <div className="rf-dash-notice"><p role="alert">{error instanceof ManagementError?error.message:'Your current role cannot access this report.'}</p>
      <Link className="rf-dash-text-link" href="/app/analytics">Open workspace summary</Link></div></>;
  }
  return <AnalyticsReport data={data}/>;
}
