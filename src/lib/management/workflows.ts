import { entitlement, feature } from '@/lib/billing/usage';
import { permitted } from '@/lib/auth/permissions';
import 'server-only';
import { stopPendingSteps } from '@/lib/database/stop-workflow';
import { randomUUID, createHash } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { requireRecentOutboxDrain } from '@/lib/database/outbox';
import { isEmailSuppressed, lockEmail } from '@/lib/database/suppression';
import { assertTrackingConfigured } from '@/lib/tracking';
import { ManagementError, object, text, id, ids, integer, variablesMissing } from './validation';
import { campaignLock, snapshot, audit } from './campaigns';
import { checkSender, availableSenders } from '@/lib/database/sender';
import { readTemplate } from './templates';
import { resolveStart, localMinute, type Step } from './flow';

function ensure(ok:unknown, message:string):asserts ok {
  if (!ok) throw new ManagementError(message);
}

async function parseSteps(ctx:WorkspaceContext, raw:unknown) {
  ensure(Array.isArray(raw) && raw.length <= 20, 'Use up to 20 steps');
  const steps:Step[] = [];
  const rules = [];
  for (const entry of raw) {
    const step = object(entry);
    if (step.kind === 'email') {
      ensure(rules.length < 10, 'Use up to 10 emails');
      const key = text(step.key,100);
      const template = await readTemplate(ctx,key);
      ensure(template.revision === integer(step.revision), 'Template changed. Choose it again.');
      const subject = text(step.subject,300);
      ensure(!/[\r\n]/.test(subject) && template.htmlBody.trim(), 'Check email subject and template');
      steps.push({kind:'email', key, revision:template.revision, name:template.name, subject});
      rules.push({ stepKey:'flow-'+steps.length, sequencePosition:steps.length, subject,
        emailTemplateId:key.startsWith('starter-') ? null : id(key), htmlBody:template.htmlBody,
        delaySeconds:60, stopOnReply:true });
    } else if (step.kind === 'delay') {
      steps.push({kind:'delay',minutes:integer(step.minutes,1,43200)});
    } else {
      const test = step.test;
      ensure(step.kind==='branch' && (test==='clicked'||test==='opened'||test==='company'||test==='tag'), 'Invalid branch');
      steps.push({kind:'branch',test,tag:test==='tag'?text(step.tag,50):'',skip:integer(step.skip,1,raw.length-steps.length-1)});
    }
  }
  return {steps,rules};
}

export async function manageWorkflow(ctx:WorkspaceContext, body:Record<string,unknown>) {
  const workspaceId = ctx.workspaceId, action = text(body.action,20);
  await requirePermission(ctx,'automation:write');
  const campaignId = action==='save' && body.id===undefined ? randomUUID() : id(body.id);
  const launch = action==='activate' || action==='resume';
  if (launch) {
    ensure(body.confirm==='SEND', 'Confirm live sending');
    await requireRecentOutboxDrain(ctx);
    assertTrackingConfigured();
  }
  const design = action==='save' ? await parseSteps(ctx,body.steps) : null;
  return getDatabase().$transaction(async tx=>{
    await requirePermission(ctx,'automation:write',tx);
    if (action==='save' || launch) await feature(tx,ctx.workspaceId,'workflows');
    await campaignLock(tx,workspaceId,campaignId);
    const current = await tx.campaign.findFirst({where:{workspaceId,id:campaignId,workflow:true,archivedAt:null}});
    if (body.id!==undefined) ensure(current && current.revision===integer(body.revision),'Workflow changed or unavailable. Refresh first.');
    const now = new Date();
    const version = {revision:{increment:1}};
    const scope = {workspaceId,campaignId};
    if (design) {
      ensure(!current || current.status==='DRAFT','Only drafts can be edited');
      const timeZone = text(body.timeZone,80);
      try { new Intl.DateTimeFormat('en',{timeZone}); } catch { throw new ManagementError('Choose a valid time zone'); }
      const scheduledAt = body.start==='' ? null : resolveStart(text(body.start,16),timeZone);
      ensure(body.start==='' || scheduledAt,'Check local time. Avoid skipped or repeated daylight saving hours.');
      const emailAccountId = body.emailAccountId ? id(body.emailAccountId) : null;
      if (emailAccountId) ensure(await tx.emailAccount.findFirst({where:{id:emailAccountId,workspaceId,active:true}}),'Sender unavailable');
      const selected = ids(body.contactIds,250);
      const contacts = await tx.contact.findMany({where:{workspaceId,id:{in:selected},archivedAt:null}});
      ensure(selected.length===contacts.length,'Contact unavailable');
      const data = { name:text(body.name,150), emailAccountId, timeZone, scheduledAt, dailyLimit:integer(body.dailyLimit,1,500),
        steps:design.steps, contentHash:createHash('sha256').update(JSON.stringify(design)).digest('hex') };
      if (current) {
        await tx.campaign.update({where:{id:campaignId},data:{...data,...version}});
        await tx.followUpRule.deleteMany({where:scope});
        await tx.campaignRecipient.deleteMany({where:scope});
      } else {
        await tx.campaign.create({data:{...data,workspaceId,id:campaignId,workflow:true,managed:true,requestKey:randomUUID(),subject:'Workflow',htmlContent:''}});
      }
      await tx.followUpRule.createMany({data:design.rules.map(rule=>({...scope,...rule}))});
      await tx.campaignRecipient.createMany({data:contacts.map(contact=>({...scope,contactId:contact.id,
        normalizedEmail:contact.normalizedEmail,personalization:snapshot(contact)}))});
    } else {
      ensure(current,'Workflow unavailable');
      const where = {id:campaignId};
      if (action==='activate') {
        ensure(current.status==='DRAFT' && body.consent===true,'Confirm documented opt-in for every selected address');
        ensure(current.emailAccountId,'Choose a sender');
        const sender=await checkSender(tx,ctx,current.emailAccountId);
        const rules = await tx.followUpRule.findMany({where:scope});
        ensure(rules.length,'Add an email step');
        const content = rules.map(rule=>[rule.subject,rule.htmlBody].join(' ')).join(' ');
        const audience = await tx.campaignRecipient.findMany({where:scope,include:{contact:true},orderBy:{normalizedEmail:'asc'}});
        ensure(audience.length && audience.length<=250,'Choose 1-250 contacts');
        const start = current.scheduledAt ?? now;
        ensure(!current.scheduledAt || (start>now && +start-+now<=366*86400000),'Choose a future start within a year');
        for (const recipient of audience) {
          const {contact,normalizedEmail} = recipient;
          await lockEmail(tx,workspaceId,normalizedEmail);
          ensure(!contact.archivedAt && contact.normalizedEmail===normalizedEmail && !await isEmailSuppressed(tx,workspaceId,normalizedEmail),'Remove suppressed, archived or changed contacts before activating');
          const missing = variablesMissing(content,object(recipient.personalization));
          ensure(!missing.length,'Missing contact fields: '+missing.slice(0,5).join(', '));
        }
        await tx.campaignRecipient.updateMany({where:scope,data:{consentAt:now,nextAt:start}});
        await tx.campaign.update({where,data:{...version,status:'RUNNING',approvedFrom:sender.fromEmail,startedAt:now}});
      } else if (action==='withdraw') {
        const recipientId = id(body.recipientId);
        const recipient = await tx.campaignRecipient.findFirst({where:{...scope,id:recipientId,consentAt:{not:null},withdrawnAt:null}});
        ensure(recipient,'Enrolment unavailable');
        await lockEmail(tx,workspaceId,recipient.normalizedEmail);
        await tx.campaignRecipient.update({where:{id:recipientId},data:{withdrawnAt:now,outcome:'Consent withdrawn',nextAt:null}});
        await tx.campaign.update({where,data:version});
        await audit(tx,ctx,'workflow.withdraw','CampaignRecipient',recipientId);
      } else if (action==='pause' || action==='resume' || action==='cancel') {
        ensure(action==='resume' ? current.status==='PAUSED' : current.status==='RUNNING' || (action==='cancel' && current.status==='PAUSED'),'Invalid transition');
        if (action==='resume') {
          const account=await checkSender(tx,ctx,id(current.emailAccountId));
          ensure(!current.approvedFrom || current.approvedFrom===account.fromEmail,'Sender identity changed. Duplicate the workflow and obtain fresh approval.');
        }
        if (action==='cancel') {
          ensure(body.confirm==='CANCEL','Confirm cancellation');
          await tx.campaignRecipient.updateMany({where:{...scope,outcome:null},data:{outcome:'Cancelled',nextAt:null}});
        }
        await tx.campaign.update({where,data:{...version,status:action==='pause'?'PAUSED':action==='resume'?'RUNNING':'CANCELLED'}});
      } else throw new ManagementError('Unknown workflow action');

      if (action==='withdraw'||action==='cancel') {
        await stopPendingSteps(tx,workspaceId,{...scope,...(action==='withdraw'?{id:id(body.recipientId)}:{})},now);
      }
    }
    await audit(tx,ctx,'workflow.'+action,'Campaign',campaignId);
    return tx.campaign.findUniqueOrThrow({where:{id:campaignId},select:{id:true,revision:true,status:true}});
  },{timeout:20000});
}

export async function workflowDashboard(ctx:WorkspaceContext, key?:string, page=1) {
  const db=getDatabase(), workspaceId=ctx.workspaceId;
  const role = await requirePermission(ctx,key ? 'automation:write' : 'automation:read');
  const where={workspaceId,workflow:true,archivedAt:null};
  const [total,rows]=await Promise.all([
    db.campaign.count({where}),
    db.campaign.findMany({where,orderBy:[{updatedAt:'desc'},{id:'asc'}],skip:(page-1)*20,take:20,
      select:{id:true,name:true,status:true,revision:true,scheduledAt:true,timeZone:true,dailyLimit:true,
        _count:{select:{recipients:true,followUpRules:true}}}}),
  ]);
  const list=rows.map(row=>({...row,status:row.status==='RUNNING' && row.scheduledAt && row.scheduledAt>new Date()?'SCHEDULED':row.status,start:row.scheduledAt?localMinute(row.scheduledAt,row.timeZone):''}));
  if (!key) return {list,total,page,editable:permitted(role,'automation:write') && (await entitlement(db,workspaceId)).features.workflows};
  const campaign = key==='new'?null:await db.campaign.findFirst({
    where:{...where,id:id(key)},select:{id:true,name:true,status:true,revision:true,steps:true,
      followUpRules:{select:{stepKey:true,htmlBody:true}},
      emailAccountId:true,scheduledAt:true,timeZone:true,dailyLimit:true,
      recipients:{orderBy:{normalizedEmail:'asc'},take:250,select:{id:true,contactId:true,normalizedEmail:true,
        consentAt:true,withdrawnAt:true,cursor:true,trail:true,nextAt:true,outcome:true,status:true,
        jobs:{orderBy:{createdAt:'asc'},select:{stepKey:true,status:true,lastErrorCode:true,sentAt:true,attemptCount:true,availableAt:true}},
      }}},
  });
  ensure(key==='new'||campaign,'Workflow unavailable');
  const [accounts,contacts]=await Promise.all([
    availableSenders(db,workspaceId),
    db.contact.findMany({where:{workspaceId,archivedAt:null},select:{id:true,email:true},orderBy:{email:'asc'},take:1000}),
  ]);
  const plan=campaign ? {id:campaign.id,name:campaign.name,revision:campaign.revision,
    steps:campaign.steps as Step[],emailAccountId:campaign.emailAccountId||'',dailyLimit:campaign.dailyLimit,
    timeZone:campaign.timeZone,start:campaign.scheduledAt?localMinute(campaign.scheduledAt,campaign.timeZone):'',
    contactIds:campaign.recipients.map(run=>run.contactId),
  } : {name:'Untitled workflow',steps:[],emailAccountId:accounts[0]?.id||'',contactIds:[],timeZone:'UTC',start:'',dailyLimit:50};
  return {list,total,page,editable:true,detail:{plan,accounts,contacts,previews:Object.fromEntries((campaign?.followUpRules||[]).map(rule=>[rule.stepKey,rule.htmlBody||''])),status:campaign?.status||'DRAFT',runs:campaign?.recipients||[]}};
}
export type WorkflowDashboard = Awaited<ReturnType<typeof workflowDashboard>>;
