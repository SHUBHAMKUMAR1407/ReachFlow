import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {createTestDatabase,createWorkspaceFixture} from './fixtures';
import {requireWorkspaceMembership} from '../../src/lib/database/authorization';
import {getDatabase} from '../../src/lib/database/client';
import {getReport, reportCsv, reportFilters} from '../../src/lib/management/reports';
import {rateText} from '../../src/lib/management/report-model';
import {recordTrackingEvent,recordProviderEvent} from '../../src/lib/database/events';
import {issueUnsubscribeToken,processUnsubscribeToken} from '../../src/lib/database/suppression';
import {encryptCredentials} from '../../src/lib/database/credentials';
import {campaignCsv} from '../../src/lib/management/analytics';

const db=createTestDatabase();
after(async()=>{await db.$disconnect();await getDatabase().$disconnect();});
const range='start=2026-03-01&end=2026-03-31';
const target='https://example.invalid/page?ref=private-marker';
const now=new Date('2026-05-10T09:00:00Z');
const query=(key='')=>new URLSearchParams(range+'&'+key);
async function sample(workflow=false, count=6) {
  const f=await createWorkspaceFixture(db), workspaceId=f.workspace.id;
  const ctx=await requireWorkspaceMembership(f.user.id,workspaceId,'workspace:read',db);
  const accountId=randomUUID();
  const account=await db.emailAccount.create({data:{id:accountId,workspaceId,name:'Offline',fromEmail:'test@example.invalid',provider:'SMTP',
    encryptedCredentials:encryptCredentials({smtp:{host:'example.invalid',user:'offline',pass:'fictional',port:587}},workspaceId,accountId)}});
  const campaign=await db.campaign.create({data:{workspaceId,workflow,name:'=Offline, report',requestKey:randomUUID(),contentHash:'a'.repeat(64),
    createdAt:new Date('2026-03-01T00:00Z'),subject:'Offline',htmlContent:'<a href="'+target+'">Read</a>',
    steps:workflow?[{kind:'email',name:'Welcome'},{kind:'branch',test:'opened',skip:1},{kind:'delay',minutes:15}]:[]}});
  const jobs=[];
  for (let i=0;i<count;i++) {
    const email='offline'+i+'@example.invalid';
    const contact=await db.contact.create({data:{workspaceId,email,normalizedEmail:email}});
    const stamp = new Date('2026-03-0'+(i%5+1)+'T00:00Z');
    const job=await db.$transaction(async tx=>{
    await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
    const recipient=await tx.campaignRecipient.create({data:{workspaceId,campaignId:campaign.id,contactId:contact.id,normalizedEmail:email,
      consentAt:workflow?stamp:null,outcome:workflow?['Completed','Cancelled','FAILED - recorded','COMPLAINT',null][i%5]:null,
      trail:workflow?[stamp.toISOString()+' - 1 - Queued Welcome',stamp.toISOString()+' - 1 - Sent Welcome',stamp.toISOString()+' - 2 - opened - '+(i?'No':'Yes')]:[]}});
    const status=(['SENT','SENT','FAILED','UNCERTAIN','SUPPRESSED','SENT'] as const)[i%6];
    const job=await tx.emailJob.create({data:{workspaceId,campaignRecipientId:recipient.id,emailAccountId:account.id,
      stepKey:workflow?'flow-1':'initial',status,sentAt:status==='SENT'?stamp:null,updatedAt:stamp,
      lastErrorCode:i===2?'PREPARATION_FAILED':null}});
    return {...job,contactId:contact.id};
    });
    jobs.push(job);
  }
  const report=(options='')=>getReport(ctx,query(options),false,db,new Date(Math.max(Date.now()+60000,+now)));
  return {...f,ctx,workspaceId,campaign,jobs,report};
}

test('analytics: unique observations, UTC gaps, future exclusion and late arrival',async()=>{
  const f=await sample();
  const [first,other]=f.jobs;
  for(const type of ['OPENED','OPENED','CLICKED','REPLIED','DELIVERED','DELIVERED','COMPLAINED'] as const) {
    await db.emailEvent.create({data:{workspaceId:f.workspaceId,emailJobId:first.id,type,provider:'ses',
      occurredAt:new Date('2026-03-12T10:00Z'),dedupKey:randomUUID()}});
  }
  await db.emailEvent.createMany({data:[
    {workspaceId:f.workspaceId,emailJobId:other.id,type:'DELIVERED',provider:'smtp',occurredAt:now,dedupKey:randomUUID()},
    {workspaceId:f.workspaceId,emailJobId:other.id,type:'BOUNCED',provider:'ses',occurredAt:new Date('2026-04-10T00:01Z'),dedupKey:randomUUID()},
    {workspaceId:f.workspaceId,emailJobId:other.id,type:'OPENED',occurredAt:new Date('2027-04-10T00:01Z'),dedupKey:randomUUID()},
    {workspaceId:f.workspaceId,contactId:other.contactId,type:'UNSUBSCRIBED',occurredAt:new Date('2026-03-25T00:00Z'),dedupKey:randomUUID()},
  ]});
  const result=await f.report();
  const {summary:s}=result;
  assert.deepEqual([s.campaigns,s.sent,s.delivered,s.bounced,s.failed,s.uncertain,s.suppressed,s.opened,s.clicked,s.replied,s.complained,s.unsubscribed,result.unassigned],
    [1,3,1,1,1,1,1,1,1,1,1,0,1]);
  assert.equal(rateText(s,'opened'),'33.33%');
  assert.equal(result.trend.length,31);
  assert.equal(result.trend[0].opened,1);
  assert.equal(result.activity[11].opened,1);
  assert.equal(result.trend[30].sent,0);
  assert.equal((await f.report('interval=week')).trend.length,6);
  assert.equal((await f.report('interval=month')).trend.length,1);
  const detail=await f.report('view=delivery&id='+f.campaign.id+'&status=BOUNCED');
  assert.equal(detail.total,1);
  assert.equal(detail.deliveries[0].email,'offline1@example.invalid');
  assert.equal(detail.summary.bounced,1);
  assert.equal((await f.report('view=delivery&status=FAILED')).deliveries[0].reason,'Message preparation failed');
});

test('workflow enrolment, termination categories and step decisions count each recipient once',async()=>{
  const f=await sample(true,5);
  const report=await f.report('view=automation&id='+f.campaign.id);
  const s=report.summary;
  assert.deepEqual([s.workflows,s.enrolled,s.completed,s.errors,s.cancelled,s.active,s.stopped],[1,5,1,1,1,1,1]);
  assert.equal(report.steps[0].sent,2);
  assert.equal(report.steps[0].reached,5);
  assert.equal(report.steps[1].yes,1);
  assert.equal(report.steps[1].no,4);
  assert.equal(report.steps[2].reached,0);
  assert.equal((await f.report('scope=campaigns')).total,0);
});

test('analytics never expose foreign jobs, provider diagnostics or tracking-disabled signals',async()=>{
  const f=await sample(),other=await sample();
  await assert.rejects(f.report('id='+other.campaign.id));
  await assert.rejects(f.report('compare='+[f.campaign.id,other.campaign.id].join(',')));
  const job=f.jobs[0];
  await db.campaign.update({where:{id:f.campaign.id},data:{trackingEnabled:false}});
  await recordTrackingEvent(job.deliveryId,'CLICKED',target);
  assert.equal(await db.emailEvent.count({where:{workspaceId:f.workspaceId}}),0);
  await db.emailEvent.create({data:{workspaceId:f.workspaceId,emailJobId:job.id,type:'OPENED',dedupKey:randomUUID(),occurredAt:now}});
  const data=await f.report('view=delivery');
  assert.equal(data.summary.tracked,0);
  assert.equal(rateText(data.summary,'opened'),'N/A');
  assert.equal(data.deliveries.find(row=>row.status==='SENT')?.opened,null);
  await db.workspaceMember.update({where:{id:f.member.id},data:{role:'MEMBER'}});
  assert.equal((await f.report()).privileged,false);
  await assert.rejects(f.report('view=delivery'));
  await assert.rejects(reportCsv(f.ctx,query()));
  await assert.rejects(campaignCsv(f.ctx,f.campaign.id));
  await db.workspaceMember.delete({where:{id:f.member.id}});
  await assert.rejects(f.report());
});

test('reports reject invalid dates, ambiguous keys, excessive windows and invalid sort inputs',()=>{
  for (const input of ['page=-1','page=0','sort=private','start=2026-02-30&end=2026-03-02','end=2026-05-01',
    'start=2026-01-01&end=2025-12-31','start=2020-05-01&end=2026-05-01','interval=year','q=a&q=b','id=bad','workspaceId=x']) {
    assert.throws(()=>reportFilters(new URLSearchParams(input)));
  }
});

test('simulated SES rejection and bounce categories stay distinct from ambiguous sends',async()=>{
  const f=await sample();
  for(const [i,type] of ['BOUNCED','REJECTED'].entries()) {
    const event={provider:'ses',type:type as 'BOUNCED'|'REJECTED',providerEventId:randomUUID(),bounceClass:'Permanent'};
    await recordProviderEvent(f.jobs[i].deliveryId,event,{raw:'confidential@example.invalid'});
    await recordProviderEvent(f.jobs[i].deliveryId,event);
  }
  const result=await f.report('view=delivery');
  assert.equal(result.summary.rejected,1);
  assert.equal(result.summary.bounced,1);
  assert.equal(result.summary.uncertain,1);
  assert.equal(result.deliveries.filter(row=>row.reason==='Permanent bounce').length,1);
  assert.doesNotMatch(JSON.stringify(result),/confidential/);
});

test('signed-click storage has no raw URLs and unsubscribe replay affects only the originating message',async()=>{
  const f=await sample(),job=f.jobs[0];
  await Promise.all([1,2,3].map(()=>recordTrackingEvent(job.deliveryId,'CLICKED',target)));
  const saved=await db.emailEvent.findFirstOrThrow({where:{emailJobId:job.id,type:'CLICKED'}});
  assert.match(saved.target||'',/^link:[0-9a-f]{64}$/);
  const token=await issueUnsubscribeToken(f.workspaceId,job.contactId,undefined,job.id);
  await processUnsubscribeToken(token);
  await processUnsubscribeToken(token);
  const detail=await f.report('id='+f.campaign.id);
  assert.equal(detail.summary.clicked,1);
  assert.equal(detail.summary.unsubscribed,1);
  assert.deepEqual(detail.links,[{label:'Link 1',step:'initial',clicks:1}]);
  assert.doesNotMatch(JSON.stringify(detail),/private-marker|@example|link:[0-9a-f]{64}/);
  await assert.rejects(issueUnsubscribeToken(f.workspaceId,job.contactId,undefined,f.jobs[1].id));
});

test('sort, search, pagination and all-page CSV use the same scope and neutralise spreadsheet formulae',async()=>{
  const f=await sample(false,18);
  assert.equal((await f.report('view=delivery&sort=date&order=asc')).deliveries.length,15);
  const last=await f.report('view=delivery&page=2&sort=date&order=asc');
  assert.equal(last.deliveries.length,3);
  assert.equal((await f.report('view=delivery&q=Offline10@')).total,1);
  assert.equal((await f.report('q=unrelated')).total,0);
  assert.equal((await reportCsv(f.ctx,query('view=delivery'))).split('\r\n').length,19);
  assert.match(await reportCsv(f.ctx,query()),/'=Offline/);
});

test('selected comparisons use weighted, tracking-eligible denominators and the whole UTC last day',async()=>{
  const f=await sample(false,2),workspaceId=f.workspaceId;
  const other=await db.campaign.create({data:{
    workspaceId,workflow:false,name:'Tracking off',requestKey:randomUUID(),contentHash:'b'.repeat(64),
    trackingEnabled:false,subject:'Example',htmlContent:'<p>Offline only</p>',
  }});
  const email='consented@example.invalid';
  const contact=await db.contact.create({data:{workspaceId,email,normalizedEmail:email}});
  const recipient=await db.campaignRecipient.create({data:{workspaceId,campaignId:other.id,contactId:contact.id,normalizedEmail:email}});
  const send=async(at:Date|null,stepKey:string)=>db.$transaction(async tx=>{
    await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
    return tx.emailJob.create({data:{workspaceId,campaignRecipientId:recipient.id,emailAccountId:f.jobs[0].emailAccountId,status:'SENT',stepKey,sentAt:at}});
  });
  await send(new Date('2026-03-31T23:59:59.999Z'),'initial');
  await send(new Date('2026-04-01T00:00:00Z'),'after');
  await send(null,'unknown');
  await recordTrackingEvent(f.jobs[0].deliveryId,'OPENED');
  const result=await f.report('compare='+[other.id,f.campaign.id].join(',')+'&sort=openRate');
  assert.equal(result.rows.length,2);
  assert.equal(result.summary.sent,3);
  assert.equal(result.summary.tracked,2);
  assert.equal(rateText(result.summary,'opened'),'50%');
  assert.equal(result.trend[30].sent,1);
  assert.equal(result.undated,1);
  assert.equal(rateText(result.rows[1],'opened'),'N/A');
  assert.equal((await f.report('view=delivery&sort=attempts&order=asc')).total,3);
  assert.equal((await f.report('view=delivery&sort=status&status=SUPPRESSED')).total,0);
});

test('tracking is silent after withdrawal and duplicate destination clicks collapse per message',async()=>{
  const f=await sample(false,2);
  const first=f.jobs[0];
  await recordTrackingEvent(first.deliveryId,'CLICKED',target);
  await recordTrackingEvent(first.deliveryId,'CLICKED','https://example.invalid/other');
  await recordTrackingEvent(first.deliveryId,'CLICKED',target);
  const token=await issueUnsubscribeToken(f.workspaceId,first.contactId,undefined,first.id);
  await processUnsubscribeToken(token);
  await recordTrackingEvent(first.deliveryId,'OPENED');
  assert.equal(await db.emailEvent.count({where:{emailJobId:first.id,type:'OPENED'}}),0);
  const data=await f.report('id='+f.campaign.id);
  assert.equal(data.summary.clicked,1);
  assert.equal(data.summary.unsubscribed,1);
  assert.equal(data.links[0].clicks,1);
});

test('workflow cohorts include unsent enrolments and decline to assign manual opt-outs to campaigns',async()=>{
  const f=await sample(true,5);
  await db.emailJob.deleteMany({where:{workspaceId:f.workspaceId}});
  await db.emailEvent.create({data:{workspaceId:f.workspaceId,contactId:f.jobs[0].contactId,
    type:'UNSUBSCRIBED',dedupKey:randomUUID(),occurredAt:new Date('2026-03-10T10:00Z')}});

  const result=await f.report('view=automation&sort=completed&order=asc');
  assert.equal(result.summary.sent,0);
  assert.equal(result.summary.enrolled,5);
  assert.equal(result.unassigned,1);
  assert.equal(result.summary.unsubscribed,0);
  assert.equal(result.trend[0].completed,1);
  assert.equal(result.trend[1].cancelled,1);
  assert.equal(result.trend[2].errors,1);
  assert.equal(rateText(result.summary,'replied'),'N/A');
  const none=await f.report('q=no+matching+name');
  assert.equal(none.total,0);
  assert.equal(none.summary.sent,0);
});
