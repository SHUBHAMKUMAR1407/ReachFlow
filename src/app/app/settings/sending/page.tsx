import { permitted } from '@/lib/auth/permissions';
import { dashboardContext } from '@/lib/dashboard/context';
import { EmptyState, LegacyNotice } from '@/components/dashboard/Shared';
import { sendingDashboard } from '@/lib/management/sending';
import { SendingAccounts } from '@/components/management/SendingAccounts';

export default async function Page({searchParams}:{searchParams:Promise<{gmail?:string}>}) {
  const ctx=await dashboardContext();
  if(!ctx)return <LegacyNotice/>;
  if((ctx && !permitted(ctx.role,'account:manage')))return <EmptyState title="Administrator access required" description="Owners and admins manage sender permissions, sending limits and domain verification."/>;
  return <SendingAccounts key={ctx.workspaceId} data={await sendingDashboard(ctx)} gmailStatus={(await searchParams).gmail}/>;
}
