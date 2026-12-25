import { dashboardContext, readPage, ManagementError } from '@/data/api';
import { WizardController } from '@/components/wizard/WizardController';
import { notFound } from 'next/navigation';
import { CampaignComposer } from '@/components/management/CampaignComposer';
import { PageHeader } from '@/components/dashboard/Shared';
export default async function Page({searchParams}:{searchParams:Promise<{template?:string}>}) {
 const ctx = await dashboardContext('campaign:write'), key = (await searchParams).template;
 let source;
 if (ctx && key) {
   try { source = await readPage('template', { id: key }); }
   catch (error) { if (error instanceof ManagementError) notFound(); throw error; }
 }
 return <><PageHeader title="Create a campaign" description="Build, save and review your outreach before explicitly scheduling or sending." /><section id="campaign" aria-label="Campaign creation wizard">{ctx ? <CampaignComposer key={ctx.workspaceId+key} data={await readPage('composer')} source={source} /> : <WizardController />}</section></>;
}
