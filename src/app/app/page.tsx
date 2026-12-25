import { permitted } from '@/lib/auth/permissions';
import { dashboardContext, getDashboardShellState } from '@/lib/dashboard/context';
import { getOverview, getCampaigns, rangeDays } from '@/lib/dashboard/queries';
import { OverviewHeader, QuickActions, OnboardingChecklist } from '@/components/dashboard/Overview';
import { CampaignTable } from '@/components/dashboard/CampaignTable';
import { LegacyNotice, PageHeader } from '@/components/dashboard/Shared';
export default async function Page({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
 const ctx = await dashboardContext();
 if (!ctx) return <><PageHeader title="Your outreach workspace" description="Your existing workflow, in a new home." /><LegacyNotice /></>;
 const [data, campaigns, state] = await Promise.all([searchParams.then(query => getOverview(ctx, rangeDays(query.days))), getCampaigns(ctx), getDashboardShellState()]);
 return <><OverviewHeader canCreate={permitted(ctx.role,"campaign:write")} name={state.name} data={data} />{permitted(ctx.role,"contacts:write") && <div className="rf-dash-two-column"><QuickActions admin={permitted(ctx.role,"account:manage")}/><OnboardingChecklist data={data} verified={state.verified} /></div>}<CampaignTable canCreate={permitted(ctx.role,"campaign:write")} data={campaigns} recent /></>;
}
