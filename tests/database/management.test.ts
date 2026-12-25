import { approvedFixture } from './fixtures';
import { manageWorkflow } from '../../src/lib/management/workflows';
import { advanceWorkflows } from '../../src/lib/database/workflows';
import { designs } from '../../src/lib/management/library';
import { resolveStart, localMinute } from '../../src/lib/management/flow';
import { processDatabaseEmailJob, type ProviderFactory } from '../../src/lib/database/processor';

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { getDatabase } from '../../src/lib/database/client';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { encryptCredentials } from '../../src/lib/database/credentials';
import { recordOutboxHeartbeat } from '../../src/lib/database/outbox';
import { suppressEmail } from '../../src/lib/database/suppression';
import { claimEmailJob, beginEmailSend, completeEmailJob } from '../../src/lib/database/delivery';
import { saveDraft, transitionCampaign, duplicateCampaign } from '../../src/lib/management/campaigns';
import { manageContact, manageList, manageTemplate, manageAutomation, manualSuppression, importContacts, saveAccount } from '../../src/lib/management/records';
import { contactCsv, managementData, composerData, contactActivity } from '../../src/lib/management/queries';
import { campaignAnalytics, campaignCsv } from '../../src/lib/management/analytics';
import { designContent, csv, html } from '../../src/lib/management/validation';
import { previewDocument } from '../../src/lib/email-preview';
import { reconcileCampaigns } from '../../src/lib/database/lifecycle';
process.env.AUTH_MODE='users';process.env.PERSISTENCE_MODE='postgres';process.env.TENANT_EMAIL_HOST_ALLOWLIST='smtp.example.invalid';
process.env.TRACKING_SIGNING_SECRET=randomBytes(32).toString('hex');process.env.NEXT_PUBLIC_BASE_URL='https://reachflow.example.invalid';
const db=createTestDatabase();after(async()=>{await db.$disconnect();await getDatabase().$disconnect();});
async function fixture(){
 const f=await createWorkspaceFixture(db),ctx=await requireWorkspaceMembership(f.user.id,f.workspace.id,'campaign:send',db);
 const accountId=randomUUID();
 const account=await db.emailAccount.create({data:{id:accountId,workspaceId:f.workspace.id,name:'Fictional',provider:'SMTP',fromEmail:'sender@example.invalid',active:true,encryptedCredentials:encryptCredentials({smtp:{host:'smtp.example.invalid',port:587,user:'sender@example.invalid',pass:'offline'}},f.workspace.id,accountId)}});
 await approvedFixture(db,f.workspace.id,accountId);
 const contact=await manageContact(ctx,{action:'save',email:'contact@example.invalid',firstName:'Fictional',company:'Example',attributes:{}});
 await recordOutboxHeartbeat(f.workspace.id);
 return {...f,ctx,account,contact,input:{name:'Fictional draft',subject:'Hello {{firstName}}',htmlContent:'<p>For {{company}}</p>',emailAccountId:accountId,contactIds:[contact.id],editorBlocks:[]}};
}
test('draft CRUD uses revisions, creates zero jobs and validates ownership/personalisation',async()=>{
 const f=await fixture(),foreign=await fixture(),draft=await saveDraft(f.ctx,f.input);
 assert.equal(await db.emailJob.count({where:{workspaceId:f.workspace.id}}),0);
 const updated=await saveDraft(f.ctx,{...f.input,id:draft.id,revision:draft.revision,name:'Edited'});
 await assert.rejects(saveDraft(f.ctx,{...f.input,id:draft.id,revision:draft.revision}));
 await assert.rejects(saveDraft(f.ctx,{...f.input,emailAccountId:foreign.account.id}));
 await assert.rejects(saveDraft(f.ctx,{...f.input,contactIds:[foreign.contact.id]}));
 const missing=await saveDraft(f.ctx,{...f.input,subject:'Hello {{notProvided}}'});
 await assert.rejects(transitionCampaign(f.ctx,{id:missing.id,revision:missing.revision,action:'launch',confirm:'SEND'}),/Personalisation/);
 assert.equal(await db.emailJob.count({where:{workspaceId:f.workspace.id}}),0);
 assert.equal((await composerData(f.ctx,updated.id)).campaign?.name,'Edited');
 await assert.rejects(composerData(foreign.ctx,updated.id));
});
test('scheduling is persistent; early claims are denied and cancel fences claimed work',async()=>{
 const f=await fixture(),draft=await saveDraft(f.ctx,f.input);
 await transitionCampaign(f.ctx,{...draft,action:'schedule',confirm:'SCHEDULE',scheduledAt:new Date(Date.now()+86400000).toISOString()});
 const job=await db.emailJob.findFirstOrThrow({where:{workspaceId:f.workspace.id}});
 assert.equal(await claimEmailJob(job.id),null);
 await db.campaign.update({where:{id:draft.id},data:{scheduledAt:new Date(0)}});await db.emailJob.update({where:{id:job.id},data:{availableAt:new Date(0)}});
 const claim=await claimEmailJob(job.id);assert.ok(claim?.leaseToken);
 const current=await db.campaign.findUniqueOrThrow({where:{id:draft.id}});
 await transitionCampaign(f.ctx,{id:draft.id,revision:current.revision,action:'cancel',confirm:true});
 assert.equal(await beginEmailSend(job.id,claim.leaseToken),null);
 assert.equal((await db.emailJob.findUniqueOrThrow({where:{id:job.id}})).lastErrorCode,'CAMPAIGN_CANCELLED');
 const copy=await duplicateCampaign(f.ctx,draft.id);
 assert.equal((await db.campaign.findUniqueOrThrow({where:{id:copy.id}})).status,'DRAFT');
 assert.equal(await db.emailJob.count({where:{campaignRecipient:{campaignId:copy.id}}}),0);
});
test('pause/resume gates admission; cancellation cannot recall an already admitted provider send',async()=>{
 const f=await fixture(),draft=await saveDraft(f.ctx,f.input);await transitionCampaign(f.ctx,{...draft,action:'launch',confirm:'SEND'});
 const job=await db.emailJob.findFirstOrThrow({where:{workspaceId:f.workspace.id}}),claim=await claimEmailJob(job.id);assert.ok(claim?.leaseToken);
 let current=await db.campaign.findUniqueOrThrow({where:{id:draft.id}});
 await transitionCampaign(f.ctx,{id:draft.id,revision:current.revision,action:'pause',confirm:true});
 assert.equal(await beginEmailSend(job.id,claim.leaseToken),null);assert.equal(await claimEmailJob(job.id),null);
 current=await db.campaign.findUniqueOrThrow({where:{id:draft.id}});await transitionCampaign(f.ctx,{id:draft.id,revision:current.revision,action:'resume',confirm:true});
 assert.equal((await beginEmailSend(job.id,claim.leaseToken))?.status,'SENDING');
 current=await db.campaign.findUniqueOrThrow({where:{id:draft.id}});await transitionCampaign(f.ctx,{id:draft.id,revision:current.revision,action:'cancel',confirm:true});
 assert.equal((await db.emailJob.findUniqueOrThrow({where:{id:job.id}})).status,'SENDING');
 await completeEmailJob(job.id,claim.leaseToken,'fictional-accepted');assert.equal((await db.campaign.findUniqueOrThrow({where:{id:draft.id}})).status,'CANCELLED');
 await assert.rejects(saveDraft(f.ctx,{...f.input,id:draft.id,revision:current.revision}));
});
test('concurrent launch creates one outbox and suppression is rechecked immediately before admission',async()=>{
 const f=await fixture(),draft=await saveDraft(f.ctx,f.input);
 const results=await Promise.allSettled(Array.from({length:6},()=>transitionCampaign(f.ctx,{...draft,action:'launch',confirm:'SEND'})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.emailJob.count({where:{workspaceId:f.workspace.id}}),1);
 const job=await db.emailJob.findFirstOrThrow({where:{workspaceId:f.workspace.id}}),claim=await claimEmailJob(job.id);assert.ok(claim?.leaseToken);
 await manualSuppression(f.ctx,{email:'contact@example.invalid',evidence:'Fictional request',confirm:true});
 assert.equal((await beginEmailSend(job.id,claim.leaseToken))?.status,'SUPPRESSED');
});
test('contact edits preserve suppression, duplicate identity and atomic bulk ownership checks',async()=>{
 const f=await fixture(),other=await fixture();
 await db.$transaction(tx=>suppressEmail(tx,f.workspace.id,'contact@example.invalid','UNSUBSCRIBE','test'));
 await manageContact(f.ctx,{action:'save',id:f.contact.id,email:'changed@example.invalid',tags:'customer, customer, event',attributes:{region:'Example'}});
 const stored=await db.contact.findUniqueOrThrow({where:{id:f.contact.id}});assert.deepEqual(stored.tags,['customer','event']);
 assert.equal((await db.suppressionEntry.findUniqueOrThrow({where:{workspaceId_normalizedEmail:{workspaceId:f.workspace.id,normalizedEmail:stored.normalizedEmail}}})).active,true);
 await assert.rejects(manageContact(f.ctx,{action:'save',email:stored.email}));
 await assert.rejects(manageContact(f.ctx,{action:'archive',ids:[f.contact.id,other.contact.id],confirm:true}));
 assert.equal((await db.contact.findUniqueOrThrow({where:{id:f.contact.id}})).archivedAt,null);
 await manageContact(f.ctx,{action:'archive',ids:[f.contact.id],confirm:true});
 assert.equal((await managementData(f.ctx,'contacts',new URLSearchParams())).total,0);
});
test('lists are scoped, idempotent and deduplicated into drafts without deleting contacts',async()=>{
 const f=await fixture(),foreign=await fixture(),list=await manageList(f.ctx,{action:'create',name:'Example list'});
 await manageList(f.ctx,{action:'add',id:list.id,contactIds:[f.contact.id,f.contact.id]});await manageList(f.ctx,{action:'add',id:list.id,contactIds:[f.contact.id]});
 assert.equal(await db.contactListMember.count({where:{contactListId:list.id}}),1);
 await assert.rejects(manageList(f.ctx,{action:'add',id:list.id,contactIds:[foreign.contact.id]}));
 const draft=await saveDraft(f.ctx,{...f.input,listIds:[list.id]});assert.equal(draft.recipients,1);
 await manageList(f.ctx,{action:'rename',id:list.id,name:'Renamed'});await manageList(f.ctx,{action:'remove',id:list.id,contactIds:[f.contact.id]});
 await manageList(f.ctx,{action:'delete',id:list.id,confirm:true});assert.ok(await db.contact.findUnique({where:{id:f.contact.id}}));
});
test('templates sanitise hostile HTML, use revision checks, duplicate and archive safely',async()=>{
 const f=await fixture();const template=await manageTemplate(f.ctx,{action:'save',name:'Example',subject:'Hello',htmlBody:'<script>alert(1)</script><img src="https://example.invalid/x" onerror="alert(1)"><iframe src="https://example.invalid"></iframe><p>Useful</p>',editorBlocks:[]});
 const original=await db.emailTemplate.findUniqueOrThrow({where:{id:template.id}});assert.doesNotMatch(original.htmlBody,/script|onerror|iframe/i);assert.match(original.htmlBody,/Useful/);
 await manageTemplate(f.ctx,{action:'save',id:template.id,revision:1,name:'Edited',subject:'Hello',htmlBody:'<p>New</p>'});
 await assert.rejects(manageTemplate(f.ctx,{action:'save',id:template.id,revision:1,name:'Stale',subject:'x',htmlBody:'x'}));
 const copy=await manageTemplate(f.ctx,{action:'duplicate',id:template.id});assert.notEqual(copy.id,template.id);
 await manageTemplate(f.ctx,{action:'archive',id:template.id,confirm:true});assert.ok((await db.emailTemplate.findUniqueOrThrow({where:{id:template.id}})).archivedAt);
 const preview=previewDocument('<meta http-equiv="refresh" content="0;url=https://example.invalid"><script>bad()</script><a href="javascript:alert(1)">Click</a>');
 assert.doesNotMatch(preview,/http-equiv="refresh"|<script|javascript:/i);assert.match(preview,/default-src/);
 assert.doesNotMatch(html('<form><input><button>Submit</button></form><p>Safe</p>'),/<form|<input|<button/);
 assert.match(csv([[' =1+1','@formula','+2','-2','safe']]),/' =1\+1/);
});
test('CSV mapping imports valid rows, reports invalid/duplicate rows and preserves archived subscriptions',async()=>{
 const f=await fixture();await db.$transaction(tx=>suppressEmail(tx,f.workspace.id,'contact@example.invalid','UNSUBSCRIBE'));
 const summary=await importContacts(f.ctx,{duplicates:'update',rows:[{email:'contact@example.invalid',firstName:'Updated',suppressed:'FALSE'},{email:'new@example.invalid',tags:'example'},{email:'NEW@example.invalid'},{email:'invalid'}]});
 assert.equal(summary.imported,2);assert.equal(summary.invalid,2);assert.equal((await db.suppressionEntry.findFirstOrThrow({where:{workspaceId:f.workspace.id}})).active,true);
 const skipped=await importContacts(f.ctx,{duplicates:'skip',rows:[{email:'new@example.invalid'}]});assert.equal(skipped.skipped,1);
 await assert.rejects(importContacts(f.ctx,{duplicates:'update',rows:Array.from({length:501},()=>({email:'x@example.invalid'}))}));
});
test('follow-up steps pause safely and active campaign content cannot be rewritten',async()=>{
 const f=await fixture(),draft=await saveDraft(f.ctx,{...f.input,rules:[{delaySeconds:3600,subject:'Follow-up',htmlBody:'<p>Hello {{firstName}}</p>'},{delaySeconds:7200,subject:'Second',htmlBody:'<p>Hello</p>'}]});
 const rule=await db.followUpRule.findFirstOrThrow({where:{campaignId:draft.id},orderBy:{sequencePosition:'asc'}});assert.equal(rule.sequencePosition,1);
 await manageAutomation(f.ctx,{action:'toggle',id:rule.id,active:false,confirm:true});
 let current=await db.campaign.findUniqueOrThrow({where:{id:draft.id}});await transitionCampaign(f.ctx,{id:draft.id,revision:current.revision,action:'launch',confirm:'SEND'});
 await assert.rejects(saveDraft(f.ctx,{...f.input,id:draft.id,revision:current.revision}));
 await manageAutomation(f.ctx,{action:'toggle',id:rule.id,active:true,confirm:true});current=await db.campaign.findUniqueOrThrow({where:{id:draft.id}});assert.equal(current.status,'RUNNING');
});
test('campaign analytics isolate tenants and distinguish accepted delivery from observed engagement',async()=>{
 const f=await fixture(),other=await fixture(),draft=await saveDraft(f.ctx,f.input);await transitionCampaign(f.ctx,{...draft,action:'launch',confirm:'SEND'});
 const job=await db.emailJob.findFirstOrThrow({where:{workspaceId:f.workspace.id}}),claim=await claimEmailJob(job.id);assert.ok(claim?.leaseToken);await beginEmailSend(job.id,claim.leaseToken);await completeEmailJob(job.id,claim.leaseToken,'fictional');
 for(const type of ['OPENED','OPENED','DELIVERED'] as const)await db.emailEvent.create({data:{workspaceId:f.workspace.id,emailJobId:job.id,campaignRecipientId:job.campaignRecipientId,type,provider:'ses',dedupKey:randomUUID()}});
 const report=await campaignAnalytics(f.ctx,draft.id);assert.equal(report.metrics.accepted,1);assert.equal(report.metrics.verifiedDeliveries,1);assert.equal(report.metrics.uniqueOpens,1);assert.equal(report.totals.OPENED,2);assert.equal(report.metrics.openRate,100);
 assert.match(await campaignCsv(f.ctx,draft.id),/contact@example.invalid/);await assert.rejects(campaignAnalytics(other.ctx,draft.id));assert.ok(f.contact.id);await assert.rejects(contactActivity(other.ctx,f.contact.id));
 await reconcileCampaigns(f.workspace.id);assert.equal((await db.campaign.findUniqueOrThrow({where:{id:draft.id}})).status,'COMPLETED');
});
test('members cannot provision senders or suppress; revoked members cannot mutate any module',async()=>{
 const f=await fixture();await db.workspaceMember.update({where:{id:f.member.id},data:{role:'MEMBER'}});
 await assert.rejects(saveAccount(f.ctx,{provider:'SMTP',name:'No',host:'smtp.example.invalid',port:587,user:'sender@example.invalid',pass:'offline'}));
 await assert.rejects(manualSuppression(f.ctx,{email:'no@example.invalid',evidence:'test',confirm:true}));
 await db.auditLog.updateMany({where:{workspaceId:f.workspace.id,actorMemberId:f.member.id},data:{actorMemberId:null}});
 await db.workspaceMember.delete({where:{id:f.member.id}});
 await assert.rejects(saveDraft(f.ctx,f.input));await assert.rejects(manageContact(f.ctx,{action:'save',email:'no@example.invalid'}));await assert.rejects(manageList(f.ctx,{action:'create',name:'No'}));await assert.rejects(manageTemplate(f.ctx,{action:'save',name:'No',subject:'No',htmlBody:'No'}));
});

test('safe test personalizes eligible contacts without creating drafts, jobs or events', async () => {
  const f = await fixture(), other = await fixture();
  const blocked = await manageContact(f.ctx, { action: 'save', email: 'excluded@example.invalid' });
  await manualSuppression(f.ctx, { email: 'excluded@example.invalid', evidence: 'Fictional opt-out', confirm: true });
  await manageContact(f.ctx, { action: 'save', id: f.contact.id, email: 'contact@example.invalid', firstName: '<Example>', company: 'Demo' });
  const input = { ...f.input, contactIds: [f.contact.id, blocked.id], rules: [
    { subject: 'Follow up', htmlBody: '<p>{{region}}</p>', delaySeconds: 3600 },
  ] };
  const result = await saveDraft(f.ctx, input, 'test');
  assert.deepEqual([result.eligible, result.suppressed, result.incomplete], [1,1,1]);
  assert.deepEqual(result.missing, ['region']);
  assert.equal(result.previews.length, 2);
  assert.match(result.previews[0].subject, /<Example>/);
  assert.match(result.previews[0].html, /Demo/);
  await assert.rejects(saveDraft(other.ctx, input, 'test'));
  const where = { workspaceId: f.workspace.id };
  assert.equal(await db.campaign.count({ where }), 0);
  assert.equal(await db.emailJob.count({ where }), 0);
  assert.equal(await db.emailEvent.count({ where }), 0);
});

test('contact opt-outs require management rights and protect only the verified workspace address', async () => {
  const f = await fixture(), other = await fixture();
  const action = { action: 'unsubscribe', id: f.contact.id, email: 'contact@example.invalid', evidence: 'Fictional request', confirm: true };
  await assert.rejects(manageContact(other.ctx, action));
  await assert.rejects(manageContact(f.ctx, { ...action, email: 'different@example.invalid' }));
  await manageContact(f.ctx, action);
  await manageContact(f.ctx, action);
  assert.ok(f.contact.id);
  assert.equal((await contactActivity(f.ctx, f.contact.id)).length, 1);
  await importContacts(f.ctx, { duplicates:'skip', rows:[{email:action.email,suppressed:'TRUE'}] });
  const filtered = await managementData(f.ctx,'contacts',new URLSearchParams('status=suppressed&sort=name&order=asc'));
  assert.ok(filtered.total>0);
  const eligible = await managementData(f.ctx,'contacts',new URLSearchParams('status=eligible'));
  const unfiltered = await managementData(f.ctx,'contacts',new URLSearchParams());
  assert.equal(filtered.total+eligible.total,unfiltered.total);
  assert.equal((await managementData(f.ctx,'contacts',new URLSearchParams('status=suppressed&q=%25%25%25%25%25'))).total,0);
  const emptyPage=await managementData(f.ctx,'contacts',new URLSearchParams('status=suppressed&page=999'));
  assert.equal(emptyPage.rows.length,0);
  assert.equal(emptyPage.total,filtered.total);
  const params = new URLSearchParams('status=suppressed');
  assert.equal((await managementData(f.ctx,'contacts',params)).rows[0].suppression, 'UNSUBSCRIBE');
  assert.equal((await managementData(other.ctx,'contacts',params)).total, 0);
  await db.workspaceMember.update({ where: { id: other.member.id }, data: { role: 'MEMBER' } });
  await assert.rejects(manageContact(other.ctx, { ...action, id: other.contact.id }));
});

test('CSV updates retain custom values, reject oversized data and export filtered contacts across pages', async () => {
  const f = await fixture(), other = await fixture();
  const rows = Array.from({ length: 26 }, (_, i) => ({
    email: 'row' + i + '@example.invalid', tags: 'Sales, Sales', lastName: 'Fictional', region: 'North',
  }));
  const result = await importContacts(f.ctx, { duplicates: 'skip', rows: [...rows,
    { email: 'bad@example.invalid', phone: '0'.repeat(51) },
    { email: 'badtag@example.invalid', tags: 'a'.repeat(51) },
  ] });
  assert.equal(result.invalid, 2);
  await importContacts(f.ctx, { duplicates: 'update', rows: [{ email: rows[0].email, company: '=Example', plan: 'Gold' }] });
  await importContacts(f.ctx, {duplicates:'skip', rows:[{email:rows[1].email,unsubscribed:'yes'}]});
  assert.equal((await managementData(f.ctx,'contacts',new URLSearchParams('status=suppressed'))).total,1);
  const params = new URLSearchParams('q=fictional&tag=Sales&page=2');
  const resultPage = await managementData(f.ctx, 'contacts', params);
  assert.equal(resultPage.rows.length, 1);
  const output = await contactCsv(f.ctx, params);
  assert.equal(output.split('\r\n').length, 27);
  assert.match(output, /North/);
  assert.match(output, /Gold/);
  assert.match(output, /'=Example/);
  assert.doesNotMatch(output, /contact@example.invalid/);
  assert.doesNotMatch(await contactCsv(other.ctx, params), /Gold/);
  assert.equal((await managementData(f.ctx,'contacts',new URLSearchParams('q=%25'))).total,0);
  const duplicates = await importContacts(f.ctx, {duplicates:'skip', rows:[{email:rows[2].email},{email:rows[2].email,suppressed:'true'}]});
  assert.equal(duplicates.invalid,1);
  assert.equal((await managementData(f.ctx,'contacts',new URLSearchParams('status=suppressed'))).total,2);
  await assert.rejects(managementData(f.ctx, 'contacts', new URLSearchParams('status=typo')));
  await assert.rejects(managementData(f.ctx, 'campaigns', new URLSearchParams('since=2026-02-31')));
});

test('visual drafts restore blocks and preheader, reject stale revisions and never enqueue jobs',async () => {
  const f = await fixture(), other = await fixture();
  const { layout, piece, serialize, initialDesign, renderEmail } = await import('../../src/lib/management/design');
  const design = { subject:'News for {{company}}', layout:{...layout,preheader:'Preview for {{firstName}}'}, pieces:[
    { ...piece('heading','h'), content:'Hello {{firstName}}' },
    { ...piece('button','go'), link:'https://example.invalid/read?a=one&b=two' },
    { ...piece('columns','cols'), right:'{{company}}' },
  ] };
  const value = serialize(design);
  const input = { ...f.input, subject:design.subject, htmlContent:'<p>Untrusted alternative</p>', editorBlocks:value.blocks };
  const draft = await saveDraft(f.ctx,input);
  const prior = (await composerData(f.ctx,draft.id)).campaign!;
  assert.deepEqual(initialDesign(prior.subject,prior.htmlContent,prior.editorBlocks),design);
  assert.match(prior.htmlContent,/max-width:\s*600px/);
  assert.match(prior.htmlContent,/role="presentation"/);
  assert.match(prior.htmlContent,/Preview for {{firstName}}/);
  assert.doesNotMatch(prior.htmlContent,/Untrusted alternative/);
  const next = await saveDraft(f.ctx,{...input,id:draft.id,revision:draft.revision,subject:'New subject'});
  assert.equal(next.revision,draft.revision+1);
  await assert.rejects(saveDraft(f.ctx,{...input,...draft}));
  await assert.rejects(saveDraft(other.ctx,{...input,...next}));
  const sample = await saveDraft(f.ctx,{...input,...next},'test');
  assert.match(sample.previews[0].html,/Hello Fictional/);
  assert.equal(await db.emailJob.count({where:{workspaceId:f.workspace.id}}),0);
  const copy = await duplicateCampaign(f.ctx,draft.id);
  assert.deepEqual((await composerData(f.ctx,copy.id)).campaign?.editorBlocks, value.blocks);
  assert.equal(renderEmail(design),value.html);
  const unfinished = serialize({...design,pieces:[piece('image','pending')]});
  const partial = await saveDraft(f.ctx,{...input,...next,editorBlocks:unfinished.blocks});
  const restored = (await composerData(f.ctx,partial.id)).campaign!;
  assert.deepEqual(restored.editorBlocks,unfinished.blocks);
  await assert.rejects(saveDraft(f.ctx,{...input,...partial,editorBlocks:unfinished.blocks},'test'));
  assert.equal(await db.emailJob.count({where:{workspaceId:f.workspace.id}}),0);
});

test('email output covers every block and rejects invalid structures, links and dangerous markup', async () => {
  const { layout,piece,kinds,serialize,initialDesign,issue,libraryCategory,safeUrl } = await import('../../src/lib/management/design');
  const { withUnsubscribe } = await import('../../src/lib/database/personalization');
  const { default: juice } = await import('juice');
  const example = {
    subject:'Accessible email',layout,
    pieces:kinds.map(type => {
      const b = piece(type,type);
      if (type === 'image') return {...b,content:'data:image/png;base64,AA==',alt:'An example'};
      if (type === 'button' || type === 'social') return {...b,link:'https://example.invalid'};
      if (type === 'text') return {...b,content:'<script>example</script> & {{email}}'};
      if (type === 'html') return {...b,content:'<p onclick="alert(1)">Imported</p><script>bad()</script>'};
      return b;
    }),
  };
  const output = serialize(example);
  assert.doesNotMatch(output.html,/<script|onclick=/i);
  const clean = designContent(output.blocks,'',example.subject);
  assert.match(clean.html,/alt="An example"/);
  assert.match(clean.html,/data:image\/png/);
  assert.match(clean.html,/lang="en"/);
  assert.match(clean.html,/&lt;script&gt;/);
  assert.match(clean.html,/href="#rf-unsubscribe"/);
  assert.match(clean.html,/rf-column/);
  const final = withUnsubscribe(juice(clean.html),'https://example.invalid/stop?id=one&flag=true');
  assert.match(final,/stop\?id=one&amp;flag=true/);
  assert.equal(final.match(/>Unsubscribe</g)?.length,1);
  assert.doesNotMatch(final,/#rf-unsubscribe/);
  assert.match(final,/max-width:\s*600px/);
  assert.match(withUnsubscribe('<p>Legacy</p>','https://example.invalid/stop'),/Unsubscribe/);
  assert.doesNotMatch(previewDocument(output.html),/href=|https:\/\/example.invalid|<script/i);
  assert.equal(safeUrl('javascript:alert(1)'),false);
  assert.equal(safeUrl('data:image/svg+xml;base64,QQ==',true),false);
  const image = piece('image','image');
  assert.ok(issue(image));
  assert.throws(()=>designContent([layout,image],'','Test'));
  assert.doesNotThrow(()=>designContent([layout,image],'','Test',true));
  assert.throws(()=>designContent([layout,{...piece('text','one'),color:'url(bad)'}],'','Test'));
  assert.throws(()=>designContent([layout,piece('text','one'),piece('text','one')],'','Test'));
  assert.throws(()=>designContent([layout,{...piece('text','one'),size:999}],'','Test'));
  assert.equal(initialDesign('Old','<b>Legacy</b>',[]).pieces[0].content,'<b>Legacy</b>');
  const f = await fixture(), other = await fixture();
  const content = serialize({...example,pieces:[piece('heading','example')]});
  const template = await manageTemplate(f.ctx,{action:'save',name:'Reusable intro',subject:'Intro',category:libraryCategory,htmlBody:content.html,editorBlocks:content.blocks});
  const saved = (await composerData(f.ctx)).templates.find(item => item.id === template.id);
  assert.equal(saved?.category,libraryCategory);
  assert.deepEqual(saved?.editorBlocks,content.blocks);
  assert.ok(!(await composerData(other.ctx)).templates.some(item => item.id === template.id));
});

test('visual starters cover all seven categories, retain variables and copy as editable responsive designs',async()=>{
  const {categories,designs} = await import('../../src/lib/management/library');
  const {templateGallery,readTemplate} = await import('../../src/lib/management/templates');
  const {unsubscribeTag} = await import('../../src/lib/management/design');
  const f=await fixture(), other=await fixture();
  const all = await templateGallery(f.ctx,new URLSearchParams());
  assert.equal(all.rows.length,12);
  assert.equal(all.total,designs.length);
  assert.equal(all.mine,0);
  for(const category of categories) {
    const item = designs.find(template=>template.category===category && template.id.indexOf('classic')<0)!;
    assert.ok(item,category);
    const design = designContent(item.editorBlocks,'ignored',item.subject);
    assert.match(design.html,/@media/);
    assert.ok(design.html.includes(unsubscribeTag));
    assert.doesNotMatch(previewDocument(design.html),/href=|<script|onclick=/);
    assert.ok((await templateGallery(f.ctx,new URLSearchParams({category}))).rows.some(r=>r.id===item.id));
  }
  const welcome = designs[0];
  const copy = await manageTemplate(f.ctx,{action:'duplicate',id:welcome.id});
  const restored = await readTemplate(f.ctx,copy.id);
  assert.deepEqual(restored.editorBlocks,welcome.editorBlocks);
  assert.match(restored.subject,/{{firstName}}/);
  assert.match(restored.htmlBody,/{{firstName}}/);
  await assert.rejects(readTemplate(other.ctx,copy.id));
  const saved = await saveDraft(f.ctx,{...f.input,subject:restored.subject,htmlContent:restored.htmlBody,editorBlocks:restored.editorBlocks});
  const snapshot = (await composerData(f.ctx,saved.id)).campaign!;
  assert.equal(snapshot.subject,restored.subject);
  assert.deepEqual(snapshot.editorBlocks,restored.editorBlocks);
  assert.equal(await db.emailJob.count({where:{workspaceId:f.workspace.id}}),0);
  const campaignCopy = await manageTemplate(f.ctx,{action:'from-campaign',campaignId:saved.id,name:'New reusable copy',category:'Welcome'});
  assert.deepEqual((await readTemplate(f.ctx,campaignCopy.id)).editorBlocks,restored.editorBlocks);
  await assert.rejects(manageTemplate(other.ctx,{action:'from-campaign',campaignId:saved.id,name:'Cross workspace'}));
});

test('favourites are private to membership, idempotent, scoped and cleared on deletion',async()=>{
  const {templateGallery,readTemplate} = await import('../../src/lib/management/templates');
  const {designs} = await import('../../src/lib/management/library');
  const f=await fixture(),other=await fixture();
  const id=(await manageTemplate(f.ctx,{action:'duplicate',id:designs[0].id})).id;
  const membership=await db.workspaceMember.create({data:{workspaceId:f.workspace.id,userId:other.user.id,role:'MEMBER'}});
  const member=await requireWorkspaceMembership(other.user.id,f.workspace.id,'workspace:read',db);
  const favourite={action:'star',id,favourite:true};
  await manageTemplate(f.ctx,favourite);
  await manageTemplate(f.ctx,favourite);
  await manageTemplate(f.ctx,{...favourite,id:designs[2].id});
  const starred = new URLSearchParams('source=starred');
  assert.equal((await templateGallery(f.ctx,starred)).total,2);
  assert.equal((await templateGallery(member,starred)).total,0);
  assert.equal((await templateGallery(other.ctx,starred)).total,0);
  await assert.rejects(manageTemplate(other.ctx,favourite));
  await assert.rejects(manageTemplate(f.ctx,{...favourite,favourite:'false'}));
  await assert.rejects(manageTemplate(f.ctx,{...favourite,id:'starter-missing'}));
  const remove = {action:'delete',id,confirm:true,revision:1};
  await assert.rejects(manageTemplate(member,remove));
  await assert.rejects(manageTemplate(other.ctx,remove));
  await assert.rejects(manageTemplate(f.ctx,{...remove,confirm:false}));
  await assert.rejects(manageTemplate(f.ctx,{...remove,revision:3}));
  await manageTemplate(f.ctx,remove);
  await assert.rejects(readTemplate(f.ctx,id));
  await assert.rejects(manageTemplate(f.ctx,favourite));
  assert.equal((await templateGallery(f.ctx,starred)).total,1);
  assert.equal((await templateGallery(f.ctx,new URLSearchParams('source=trash'))).rows[0].id,id);
  await manageTemplate(f.ctx,{...remove,action:'restore',revision:2});
  assert.equal((await readTemplate(f.ctx,id)).revision,3);
  await manageTemplate(f.ctx,{...favourite,id:designs[2].id,favourite:false});
  assert.equal((await templateGallery(f.ctx,starred)).total,0);
  await manageTemplate(member,favourite);
  await db.workspaceMember.delete({where:{id:membership.id}});
  await assert.rejects(templateGallery(member,starred));
  await assert.rejects(manageTemplate(member,favourite));
  assert.equal(await db.templateStar.count({where:{memberId:membership.id}}),0);
});

test('imports clean unsafe markup, preserve custom fields, and support revision-checked rename and pagination',async()=>{
  const {templateGallery,readTemplate} = await import('../../src/lib/management/templates');
  const f=await fixture(), other=await fixture();
  const input={action:'import',name:'Field guide',category:'Newsletter',subject:'Note for {{firstName}}',
    htmlBody:'<script>bad()</script><a href="javascript:bad()">Open</a><table onclick="bad()"><tr><td>{{region}}</td></tr></table><form><input/></form>'};
  const item=await manageTemplate(f.ctx,input);
  const design=await readTemplate(f.ctx,item.id);
  assert.doesNotMatch(design.htmlBody+JSON.stringify(design.editorBlocks),/script|onclick|<form|<input/i);
  assert.match(design.htmlBody,/{{region}}/);
  assert.match(design.htmlBody,/Unsubscribe/);
  const rename={action:'rename',id:item.id,name:'Weekly review',revision:1,category:'Announcement'};
  await assert.rejects(manageTemplate(other.ctx,rename));
  await manageTemplate(f.ctx,rename);
  await assert.rejects(manageTemplate(f.ctx,rename));
  const renamed=await readTemplate(f.ctx,item.id);
  assert.equal(renamed.name,'Weekly review');
  assert.equal(renamed.category,'Announcement');
  assert.deepEqual(renamed.editorBlocks,design.editorBlocks);
  await assert.rejects(manageTemplate(f.ctx,{...input,htmlBody:'<script>bad()</script>'}));
  await assert.rejects(manageTemplate(f.ctx,{...input,htmlBody:'a'.repeat(180001)}));
  await assert.rejects(manageTemplate(f.ctx,{...input,category:'<tag>'}));
  await assert.rejects(manageTemplate(f.ctx,{...input,action:'duplicate'}));
  await assert.rejects(templateGallery(f.ctx,new URLSearchParams('sort=bogus')));
  await assert.rejects(templateGallery(f.ctx,new URLSearchParams('source=invalid')));
  await assert.rejects(templateGallery(f.ctx,new URLSearchParams('page=0')));
  for(let i=0;i<14;i++) await manageTemplate(f.ctx,{action:'duplicate',id:item.id,name:'Series '+String(i).padStart(2,'0')});
  const query=new URLSearchParams('source=mine&q=series&sort=name&category=Announcement');
  const page=await templateGallery(f.ctx,query);
  assert.equal(page.total,14);
  assert.equal(page.rows[0].name,'Series 00');
  query.set('page','2');
  const next=await templateGallery(f.ctx,query);
  assert.equal(next.rows.length,2);
  assert.equal(next.rows[1].name,'Series 13');
  assert.equal((await templateGallery(other.ctx,query)).total,0);
  query.set('sort','reverse');query.set('page','1');
  assert.equal((await templateGallery(f.ctx,query)).rows[0].name,'Series 13');
  assert.equal((await templateGallery(f.ctx,new URLSearchParams('source=mine&q=%25'))).total,0);
});

test('workspace headers, footers and brand elements survive editing and retain the required footer',async()=>{
  const {groups} = await import('../../src/lib/management/library');
  const {layout,piece,serialize,initialDesign,unsubscribeTag,libraryCategory} = await import('../../src/lib/management/design');
  const {templateGallery,readTemplate} = await import('../../src/lib/management/templates');
  const f = await fixture(), other = await fixture();
  for (const [index,category] of groups.entries()) {
    const block = {...piece('text','brand'+index),content:'Brand {{firstName}}',color:'#4942aa'};
    const design = {subject:'Saved element',layout:{...layout,footer:'Team news'},pieces:[block]};
    const content = serialize(design);
    const input = {action:'save',category,name:'Saved element '+index,subject:content.subject,editorBlocks:content.blocks,htmlBody:content.html};
    const saved = await manageTemplate(f.ctx,input);
    const row = await readTemplate(f.ctx,saved.id);
    assert.equal(row.category,category);
    assert.deepEqual(initialDesign(row.subject,row.htmlBody,row.editorBlocks),design);
    assert.ok(row.htmlBody.includes(unsubscribeTag));
    await assert.rejects(manageTemplate(other.ctx,{...input,id:saved.id,revision:1}));
    await manageTemplate(f.ctx,{...input,id:saved.id,revision:1,name:'Updated '+index});
    await assert.rejects(manageTemplate(f.ctx,{...input,id:saved.id,revision:1}));
  }
  const params=new URLSearchParams('source=blocks');
  assert.equal((await templateGallery(f.ctx,params)).total,groups.length);
  assert.equal((await templateGallery(other.ctx,params)).total,0);
  const multiple=serialize({subject:'More than one',layout,pieces:[piece('text','one'),piece('text','two')]});
  await assert.rejects(manageTemplate(f.ctx,{action:'save',name:'Invalid single block',category:libraryCategory,
    subject:'Multiple',editorBlocks:multiple.blocks,htmlBody:multiple.html}));
});

test('HTML re-import leaves one unsubscribe placeholder and suppresses unsafe remote CSS',async()=>{
  const f=await fixture();
  const {starter,designs} = await import('../../src/lib/management/library');
  const {readTemplate} = await import('../../src/lib/management/templates');
  const {unsubscribeTag,cleanFragment} = await import('../../src/lib/management/design');
  const existing=starter(designs[0].id)!;
  const source=existing.htmlBody.replace('</head>','<style>@import url(https://example.invalid/test.css);</style></head>');
  const copy=await manageTemplate(f.ctx,{action:'import',name:'Round trip',subject:existing.subject,htmlBody:source});
  const design=await readTemplate(f.ctx,copy.id);
  assert.equal(design.htmlBody.split(unsubscribeTag).length,2);
  assert.ok(design.htmlBody.includes('{{firstName}}'));
  assert.doesNotMatch(design.htmlBody,/@import|test\.css/);
  const cleaned = cleanFragment('<p style="background-image:url(https://example.invalid/pixel)">Example</p><a href="javascript:bad()">Test</a>');
  assert.doesNotMatch(cleaned,/pixel|javascript:/i);
  assert.match(cleaned,/Example/);
  assert.match(design.htmlBody,/@media only screen/);
  const built = html('<style>@import "https://example.invalid/bad.css"</style><p style="background:url(https://example.invalid/x)">Safe</p>');
  assert.doesNotMatch(built,/example.invalid|@import/i);
  assert.match(built,/Safe/);
});

async function sequence(start='') {
  const f=await fixture(), workspaceId=f.workspace.id;
  const saved=await manageTemplate(f.ctx,{action:'import',name:'Offline reminder',subject:'Hello {{firstName}}',htmlBody:'<p>Hello {{firstName}}</p>'});
  const mail={kind:'email',key:saved.id,revision:1,subject:'Hello {{firstName}}'};
  const plan={action:'save',name:'Offline sequence',steps:[mail,{kind:'delay',minutes:10},
    {kind:'branch',test:'company',skip:1},mail],start,timeZone:'Asia/Kolkata',dailyLimit:2,
    emailAccountId:f.account.id,contactIds:[f.contact.id]};
  const draft=await manageWorkflow(f.ctx,plan);
  const activate={...draft,action:'activate',confirm:'SEND',consent:true};
  const run=()=>db.campaignRecipient.findFirstOrThrow({where:{workspaceId,campaignId:draft.id},include:{jobs:{orderBy:{createdAt:'asc'}}}});
  const tick=()=>advanceWorkflows(workspaceId);
  return {...f,draft,workspaceId,activate,plan,mail,run,tick};
}

test('workflow local start resolves offsets, rejects DST gaps and overlaps, and stays fenced until due',async()=>{
  assert.equal(resolveStart('2027-01-01T10:30','Asia/Kolkata')?.toISOString(),'2027-01-01T05:00:00.000Z');
  assert.equal(resolveStart('2027-03-14T02:30','America/New_York'),null);
  assert.equal(resolveStart('2027-11-07T01:30','America/New_York'),null);
  const f=await sequence(localMinute(new Date(Date.now()+86400000),'Asia/Kolkata'));
  await manageWorkflow(f.ctx,f.activate);
  assert.equal(await f.tick(),0);
  assert.equal((await f.run()).jobs.length,0);
});

test('workflow revisions, workspace scoping, branch bounds and explicit consent',async()=>{
  const f=await sequence(), other=await fixture();
  await assert.rejects(manageWorkflow(other.ctx,f.activate));
  await assert.rejects(manageWorkflow(f.ctx,{...f.plan,contactIds:[other.contact.id]}));
  await assert.rejects(manageWorkflow(f.ctx,{...f.plan,steps:[{kind:'branch',test:'company',skip:4}]}));
  await assert.rejects(manageWorkflow(f.ctx,{...f.activate,consent:false}));
  await assert.rejects(manageWorkflow(f.ctx,{...f.activate,confirm:''}));
  const saved=await manageWorkflow(f.ctx,{...f.plan,...f.draft,steps:[{kind:'email',key:designs[0].id,revision:1,subject:'Sample'}]});
  assert.equal(saved.revision,2);
  await assert.rejects(manageWorkflow(f.ctx,f.activate));
  assert.equal((await f.run()).jobs.length,0);
});

test('workflow concurrent ticks queue once, mock send, delay from acceptance, branch and completion',async()=>{
  const f=await sequence();
  await manageWorkflow(f.ctx,f.activate);
  await Promise.all([f.tick(),f.tick()]);
  const {jobs,id}=await f.run();
  assert.equal(jobs.length,1);
  let calls=0;
  const mock:ProviderFactory=()=>({async send(message){
    calls++;
    assert.match(message.subject,/Fictional/);
    assert.match(message.html,/unsubscribe/i);
    return {success:true,messageId:'offline-'+calls};
  }});
  const send=(job:string)=>processDatabaseEmailJob(job,mock,{useAI:false});
  assert.equal((await send(jobs[0].id)).status,'sent');
  await send(jobs[0].id);
  assert.equal(calls,1);
  const wake=()=>db.campaignRecipient.update({where:{id},data:{nextAt:new Date(0)}});
  await wake();
  await f.tick();
  const delayed=await f.run();
  assert.equal(+delayed.nextAt!,+delayed.jobs[0].sentAt!+600000);
  assert.equal(await f.tick(),0);
  await wake();
  assert.equal(await f.tick(),1);
  const next=await f.run();
  assert.equal(next.jobs[1].stepKey,'flow-4');
  assert.equal((await send(next.jobs[1].id)).status,'sent');
  await wake();
  await f.tick();
  assert.equal((await f.run()).outcome,'Completed');
  const { getReport } = await import('../../src/lib/management/reports');
  const data=await getReport(f.ctx,new URLSearchParams('view=automation&id='+f.draft.id+'&days=7'),false,db,new Date(Date.now()+86400000));
  assert.equal(data.summary.completed,1);
  assert.equal(data.summary.sent,2);
  assert.equal(data.steps[0].sent,1);
  assert.equal(data.steps[3].sent,1);
  assert.equal(calls,2);
});

test('pause, resume and cancellation fence an already claimed workflow job',async()=>{
  const f=await sequence();
  const live=await manageWorkflow(f.ctx,f.activate);
  await f.tick();
  const job=(await f.run()).jobs[0], claim=await claimEmailJob(job.id);
  assert.ok(claim?.leaseToken);
  const paused=await manageWorkflow(f.ctx,{...live,action:'pause'});
  assert.equal(await beginEmailSend(job.id,claim.leaseToken),null);
  const resumed=await manageWorkflow(f.ctx,{...paused,action:'resume',confirm:'SEND'});
  await manageWorkflow(f.ctx,{...resumed,action:'cancel',confirm:'CANCEL'});
  assert.equal(await beginEmailSend(job.id,claim.leaseToken),null);
  assert.equal((await f.run()).outcome,'Cancelled');
});

test('withdrawal and workspace suppression both fence claimed workflow mail',async()=>{
  for (const withdrawal of [true,false]) {
    const f=await sequence(), live=await manageWorkflow(f.ctx,f.activate);
    await f.tick();
    const run=await f.run(), claim=await claimEmailJob(run.jobs[0].id);
    assert.ok(claim?.leaseToken);
    if (withdrawal) await manageWorkflow(f.ctx,{...live,action:'withdraw',recipientId:run.id});
    else await db.$transaction(tx=>suppressEmail(tx,f.workspaceId,run.normalizedEmail,'UNSUBSCRIBE'));
    assert.notEqual((await beginEmailSend(run.jobs[0].id,claim.leaseToken))?.status,'SENDING');
    assert.ok((await f.run()).withdrawnAt);
    assert.equal(await f.tick(),0);
  }
});

test('workflow rolling cap reserves once across workers and defers without burning attempts',async()=>{
  const f=await sequence();
  const extra=await manageContact(f.ctx,{action:'save',email:'second@example.invalid',firstName:'Offline',attributes:{}});
  const saved=await manageWorkflow(f.ctx,{...f.plan,...f.draft,dailyLimit:1,contactIds:[f.contact.id,extra.id],steps:[f.mail]});
  await manageWorkflow(f.ctx,{...f.activate,...saved});
  assert.equal(await f.tick(),2);
  const jobs=await db.emailJob.findMany({where:{workspaceId:f.workspaceId}});
  const reservations=await Promise.all(jobs.map(row=>claimEmailJob(row.id)));
  assert.equal(reservations.filter(Boolean).length,1);
  const held=await db.emailJob.findFirstOrThrow({where:{workspaceId:f.workspaceId,status:'PENDING'}});
  assert.equal(held.lastErrorCode,'WORKFLOW_LIMIT');
  assert.equal(held.attemptCount,0);
  assert.ok(held.availableAt>new Date());
});

test('negative branch skips exactly one action and never creates the skipped outbox row',async()=>{
  const f=await sequence();
  const saved=await manageWorkflow(f.ctx,{...f.plan,...f.draft,steps:[
    {kind:'branch',test:'tag',tag:'missing',skip:1},f.mail,f.mail,
  ]});
  await manageWorkflow(f.ctx,{...f.activate,...saved});
  await f.tick();
  assert.deepEqual((await f.run()).jobs.map(job=>job.stepKey),['flow-3']);
});

test('uncertain provider response stops the run and is never automatically repeated',async()=>{
  const f=await sequence();
  await manageWorkflow(f.ctx,f.activate);
  await f.tick();
  const run=await f.run();
  let calls=0;
  const mock:ProviderFactory=()=>({async send(){calls++;throw new Error('Offline ambiguous result');}});
  await processDatabaseEmailJob(run.jobs[0].id,mock,{useAI:false});
  await processDatabaseEmailJob(run.jobs[0].id,mock,{useAI:false});
  assert.equal(calls,1);
  await db.campaignRecipient.update({where:{id:run.id},data:{nextAt:new Date(0)}});
  await f.tick();
  assert.match((await f.run()).outcome||'',/UNCERTAIN/);
  assert.equal((await f.run()).jobs.length,1);
});

test('draft enrolment cannot bypass suppression, sender checks or campaign lifecycle',async()=>{
  const f=await sequence();
  await assert.rejects(transitionCampaign(f.ctx,{...f.draft,action:'launch',confirm:'SEND'}));
  const rule=await db.followUpRule.findFirstOrThrow({where:{workspaceId:f.workspaceId,campaignId:f.draft.id}});
  await assert.rejects(manageAutomation(f.ctx,{id:rule.id,active:false}));
  await db.$transaction(tx=>suppressEmail(tx,f.workspaceId,'contact@example.invalid','UNSUBSCRIBE'));
  await assert.rejects(manageWorkflow(f.ctx,f.activate),/suppressed/);
  assert.equal(await f.tick(),0);
  assert.equal((await f.run()).consentAt,null);
});
