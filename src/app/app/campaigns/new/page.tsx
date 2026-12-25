import { WizardController } from '@/components/wizard/WizardController';
import { dashboardContext } from '@/lib/dashboard/context';
import { readTemplate } from '@/lib/management/templates';
import { ManagementError } from '@/lib/management/validation';
import { notFound } from 'next/navigation';
import { composerData } from '@/lib/management/queries';
import { CampaignComposer } from '@/components/management/CampaignComposer';
import { PageHeader } from '@/components/dashboard/Shared';
export default async function Page({searchParams}:{searchParams:Promise<{template?:string}>}) {
 const ctx = await dashboardContext('campaign:write'), key = (await searchParams).template;
 let source;
 if (ctx && key) {
   try { source = await readTemplate(ctx,key); }
   catch (error) { if (error instanceof ManagementError) notFound(); throw error; }
 }
 return <><PageHeader title="Create a campaign" description="Build, save and review your outreach before explicitly scheduling or sending." /><section id="campaign" aria-label="Campaign creation wizard">{ctx ? <CampaignComposer key={ctx.workspaceId+key} data={await composerData(ctx)} source={source} /> : <WizardController />}</section></>;
}
