import 'server-only';
import { getDatabase } from './client';
/** Trusted worker reconciliation only. Never retries or re-enqueues deliveries. */
export async function reconcileCampaigns(workspaceId?: string) {
  const db=getDatabase();
  const campaigns=await db.campaign.findMany({where:{workspaceId,workflow:false,managed:true,status:'RUNNING',archivedAt:null},select:{id:true,workspaceId:true},take:50,orderBy:{updatedAt:'asc'}});
  for(const candidate of campaigns)await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT "id" FROM "Campaign" WHERE "id"=${candidate.id}::uuid FOR UPDATE`;
    const campaign=await tx.campaign.findUniqueOrThrow({where:{id:candidate.id},include:{followUpRules:true}});
    if(campaign.status!=='RUNNING')return;
    const recipients=await tx.campaignRecipient.findMany({where:{workspaceId:campaign.workspaceId,campaignId:campaign.id},select:{id:true,status:true,jobs:{select:{status:true,stepKey:true}}}});
    const jobs=recipients.flatMap(r=>r.jobs);
    if(!jobs.length||jobs.some(j=>['PENDING','RETRY','CLAIMED','SENDING'].includes(j.status)))return;
    if(jobs.some(j=>j.status==='UNCERTAIN')){await tx.campaign.update({where:{id:campaign.id},data:{status:'FAILED',revision:{increment:1}}});return;}
    // Paused steps keep their campaign resumable, even when no job is currently queued.
    if(campaign.followUpRules.some(r=>!r.active))return;
    for(const recipient of recipients){
      if(recipient.status!=='SENT')continue;
      for(const rule of campaign.followUpRules){
        const previous=rule.sequencePosition&&rule.sequencePosition>1?`followup-${rule.sequencePosition-1}`:'initial';
        if(recipient.jobs.some(j=>j.stepKey===previous&&j.status==='SENT')&&!recipient.jobs.some(j=>j.stepKey===rule.stepKey))return;
      }
    }
    await tx.campaign.update({where:{id:campaign.id},data:{status:jobs.some(j=>j.status==='FAILED')?'FAILED':'COMPLETED',completedAt:new Date(),revision:{increment:1}}});
  });
}
