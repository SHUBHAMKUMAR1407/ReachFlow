import { permitted } from '@/lib/auth/permissions';
import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, requireWorkspaceMembership, type WorkspaceContext } from '@/lib/database/authorization';
import { id, ManagementError, csv } from './validation';
import { percentage } from '@/lib/dashboard/queries';
export async function campaignAnalytics(ctx: WorkspaceContext, campaignId: string) {
  const db=getDatabase();
  return db.$transaction(async tx=>{
    await requirePermission(ctx,'campaign:read',tx);
    const live=await requireWorkspaceMembership(ctx.userId,ctx.workspaceId,'campaign:read',tx);
    const campaign=await tx.campaign.findFirst({where:{workspaceId:ctx.workspaceId,id:id(campaignId)},select:{id:true,name:true,subject:true,status:true,revision:true,managed:true,trackingEnabled:true,archivedAt:true,scheduledAt:true,updatedAt:true,htmlContent:true}});
    if(!campaign)throw new ManagementError('Campaign unavailable');
    const workspaceId=ctx.workspaceId, recipientFilter={workspaceId,campaignId};
    const [recipients,jobs,events,history]=await Promise.all([
      tx.campaignRecipient.findMany({where:recipientFilter,select:{id:true,normalizedEmail:true,status:true,sentAt:true},take:1001}),
      tx.emailJob.findMany({where:{workspaceId,campaignRecipient:recipientFilter},select:{id:true,stepKey:true,status:true,sentAt:true,availableAt:true,lastErrorCode:true,attemptCount:true,campaignRecipientId:true},take:6001}),
      tx.emailEvent.findMany({where:{workspaceId,...(!campaign.trackingEnabled?{type:{notIn:['OPENED','CLICKED']}}:{}),OR:[{campaignRecipient:recipientFilter},{emailJob:{campaignRecipient:recipientFilter}}]},select:{id:true,type:true,occurredAt:true,emailJobId:true,campaignRecipientId:true,provider:true},orderBy:{occurredAt:'asc'},take:50001}),
      tx.auditLog.findMany({where:{workspaceId,entityType:'Campaign',entityId:campaignId},select:{id:true,action:true,createdAt:true},orderBy:{createdAt:'desc'},take:100}),
    ]);
    if(recipients.length>1000||jobs.length>6000||events.length>50000)throw new ManagementError('Campaign exceeds interactive report limits; use an administrator-reviewed export');
    const accepted=jobs.filter(j=>j.status==='SENT'), acceptedIds=new Set(accepted.map(j=>j.id));
    const unique=(type:string,verified=false)=>new Set(events.filter(e=>(campaign.trackingEnabled || !['OPENED','CLICKED'].includes(type)) && e.type===type&&e.emailJobId&&acceptedIds.has(e.emailJobId)&&(!verified||e.provider==='ses')).map(e=>e.emailJobId)).size;
    const totals=Object.fromEntries(['OPENED','CLICKED','REPLIED','BOUNCED','COMPLAINED','UNSUBSCRIBED'].map(type=>[type,events.filter(e=>e.type===type).length]));
    const uniqueRecipients=(type:string)=>new Set(events.filter(e=>e.type===type).map(e=>e.campaignRecipientId||jobs.find(j=>j.id===e.emailJobId)?.campaignRecipientId).filter(Boolean)).size;
    const days=new Map<string,{date:string;sent:number;opened:number;clicked:number;replied:number}>();
    const point=(date:string)=>{if(!days.has(date))days.set(date,{date,sent:0,opened:0,clicked:0,replied:0});return days.get(date)!;};
    for(const job of accepted){if(!job.sentAt)continue;const p=point(job.sentAt.toISOString().slice(0,10));p.sent++;for(const [type,key] of [['OPENED','opened'],['CLICKED','clicked'],['REPLIED','replied']] as const)if(events.some(e=>e.emailJobId===job.id&&e.type===type))p[key]++;}
    const metrics={recipients:recipients.length,accepted:accepted.length,verifiedDeliveries:unique('DELIVERED',true),failed:jobs.filter(j=>j.status==='FAILED').length,uncertain:jobs.filter(j=>j.status==='UNCERTAIN').length,
      uniqueOpens:unique('OPENED'),uniqueClicks:unique('CLICKED'),uniqueReplies:unique('REPLIED'),bounced:uniqueRecipients('BOUNCED'),complaints:uniqueRecipients('COMPLAINED'),unsubscribes:uniqueRecipients('UNSUBSCRIBED'),suppressed:recipients.filter(r=>r.status==='SUPPRESSED').length,
      openRate:campaign.trackingEnabled?percentage(unique('OPENED'),accepted.length):null,clickRate:campaign.trackingEnabled?percentage(unique('CLICKED'),accepted.length):null,replyRate:percentage(unique('REPLIED'),accepted.length)};
    if (!permitted(live.role,'delivery:read')) {
      for(const recipient of recipients) recipient.normalizedEmail='Hidden';
    }
    return {campaign,metrics,totals,series:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)),recipients,jobs,events:events.slice(-100).reverse(),history};
  },{isolationLevel:'RepeatableRead',timeout:30000});
}
export async function campaignCsv(ctx:WorkspaceContext,campaignId:string){
  await requirePermission(ctx,'delivery:read');
  const report=await campaignAnalytics(ctx,campaignId);
  return csv([['Campaign',report.campaign.name],...Object.entries(report.metrics).map(([key,value])=>[key,value]),[],['Recipient','Stored state','Initial accepted','Follow-up accepted','Failed jobs','Uncertain jobs'],...report.recipients.map(r=>{
    const jobs=report.jobs.filter(j=>j.campaignRecipientId===r.id);return[r.normalizedEmail,r.status,jobs.filter(j=>j.status==='SENT'&&j.stepKey==='initial').length,jobs.filter(j=>j.status==='SENT'&&j.stepKey!=='initial').length,jobs.filter(j=>j.status==='FAILED').length,jobs.filter(j=>j.status==='UNCERTAIN').length];
  })]);
}
