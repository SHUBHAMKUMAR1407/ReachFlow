import { entitlement } from '@/lib/billing/usage';
import 'server-only';
import { stopPendingSteps } from './stop-workflow';
import { getDatabase } from './client';
import { isEmailSuppressed, lockEmail } from './suppression';
import { campaignLock } from '@/lib/management/campaigns';
import type { Step } from '@/lib/management/flow';

// One locked transaction moves a cursor and writes its outbox intent together.
// Provider calls stay in the leased delivery processor.
async function advance(workspaceId:string,campaignId:string,recipientId:string) {
  return getDatabase().$transaction(async tx=>{
    await campaignLock(tx,workspaceId,campaignId);
    const campaign = await tx.campaign.findFirst({where:{workspaceId,id:campaignId,workflow:true,status:'RUNNING',archivedAt:null}});
    if (!campaign?.emailAccountId || !(await entitlement(tx,workspaceId)).features.workflows) return 0;
    const where = {workspaceId,campaignId,id:recipientId};
    const address = await tx.campaignRecipient.findFirstOrThrow({where,select:{normalizedEmail:true}});
    await lockEmail(tx,workspaceId,address.normalizedEmail);
    const [clock] = await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS now`;
    const now = clock.now;
    const run = await tx.campaignRecipient.findFirstOrThrow({where,include:{
      contact:{select:{archivedAt:true,normalizedEmail:true,company:true,tags:true}},
      jobs:{select:{stepKey:true,status:true,sentAt:true,lastErrorCode:true}},
    }});
    if (run.outcome || !run.nextAt || run.nextAt>now || (campaign.scheduledAt && campaign.scheduledAt>now)) return 0;
    const steps = campaign.steps as Step[];
    let cursor = run.cursor, nextAt:Date|null = now, outcome:string|null = null, scheduled = 0;
    const trail = [...run.trail];
    const note = (message:string)=>trail.push(now.toISOString()+' - '+(cursor+1)+' - '+message);
    if (!run.consentAt || run.withdrawnAt || run.contact.archivedAt || run.contact.normalizedEmail!==run.normalizedEmail ||
        !['PENDING','SENT'].includes(run.status) || await isEmailSuppressed(tx,workspaceId,run.normalizedEmail)) {
      outcome = run.status==='REPLIED' ? 'Replied' : 'Ineligible or suppressed';
    }
    let anchor = run.nextAt;
    while (!outcome && cursor<steps.length) {
      const step = steps[cursor];
      if (step.kind==='delay') {
        nextAt = new Date(+anchor+step.minutes*60000);
        note('Wait until '+nextAt.toISOString());
        cursor++;
        if (nextAt>now) break;
        anchor = nextAt;
      } else if (step.kind==='branch') {
        let matches:boolean;
        if (step.test==='tag') matches = run.contact.tags.includes(step.tag);
        else if (step.test==='company') matches = !!run.contact.company?.trim();
        else matches = !!await tx.emailEvent.findFirst({where:{workspaceId,campaignRecipientId:recipientId,
          type:step.test==='clicked'?'CLICKED':'OPENED'},select:{id:true}});
        note(step.test+' - '+(matches?'Yes':'No'));
        cursor+=matches?1:1+step.skip;
      } else {
        const stepKey = 'flow-'+(cursor+1);
        const job = run.jobs.find(row=>row.stepKey===stepKey);
        if (!job) {
          await tx.emailJob.create({data:{workspaceId,campaignRecipientId:recipientId,stepKey,
            emailAccountId:campaign.emailAccountId,availableAt:now}});
          scheduled++;
          note('Queued '+step.name);
        } else if (job.status==='SENT' && job.sentAt) {
          anchor = job.sentAt;
          note('Sent '+step.name);
          cursor++;
          continue;
        } else if (['FAILED','UNCERTAIN','SUPPRESSED'].includes(job.status)) {
          outcome = job.status+' - '+(job.lastErrorCode || 'Delivery stopped');
          note(outcome);
        }
        nextAt = new Date(+now+60000);
        break;
      }
    }
    if (outcome && run.jobs.some(job=>['PENDING','RETRY','CLAIMED'].includes(job.status))) {
      await stopPendingSteps(tx,workspaceId,{id:recipientId,campaignId},now);
    }
    if (cursor>=steps.length && nextAt && nextAt<=now) outcome='Completed';
    await tx.campaignRecipient.update({where:{id:recipientId},data:{cursor,trail,outcome,nextAt:outcome?null:nextAt}});
    return scheduled;
  });
}

export async function advanceWorkflows(workspaceId:string) {
  const db = getDatabase();
  const active = {workspaceId,workflow:true,status:'RUNNING' as const,archivedAt:null};
  const due = await db.campaignRecipient.findMany({
    where:{workspaceId,nextAt:{lte:new Date()},outcome:null,campaign:active},
    orderBy:[{nextAt:'asc'},{id:'asc'}],take:50,select:{id:true,campaignId:true},
  });
  let queued=0;
  for (const run of due) queued+=await advance(workspaceId,run.campaignId,run.id);
  await db.campaign.updateMany({where:{...active,recipients:{none:{outcome:null}}},data:{
    status:'COMPLETED',completedAt:new Date(),revision:{increment:1},
  }});
  return queued;
}
