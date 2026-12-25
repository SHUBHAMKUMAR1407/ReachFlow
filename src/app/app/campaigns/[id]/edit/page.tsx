import { notFound } from 'next/navigation';
import { dashboardContext } from '@/lib/dashboard/context';
import { composerData } from '@/lib/management/queries';
import { ManagementError } from '@/lib/management/validation';
import { CampaignComposer } from '@/components/management/CampaignComposer';
import { LegacyNotice, PageHeader } from '@/components/dashboard/Shared';
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams:Promise<{ design?:string }> }) {
 const ctx = await dashboardContext('campaign:write'); if (!ctx) return <LegacyNotice />;
 let data; try { data = await composerData(ctx, (await params).id); } catch (error) { if (error instanceof ManagementError) notFound(); throw error; }
 return <><PageHeader title="Edit campaign draft" description="Only drafts without delivery jobs can be edited. Save before leaving this page." /><CampaignComposer key={data.campaign?.id} data={data} designFirst={(await searchParams).design === 'true'} /></>;
}
