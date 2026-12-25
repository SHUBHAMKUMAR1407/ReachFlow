import { auth } from 'googleapis/build/src/apis/oauth2';
import { gmailProvider, encodeGmailMessage } from '../../src/lib/google/provider';
import { syncGmailReplies, matchingReply } from '../../src/lib/google/replies';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { createTestDatabase, createWorkspaceFixture } from './fixtures';
import { getDatabase } from '../../src/lib/database/client';
import { requireWorkspaceMembership } from '../../src/lib/database/authorization';
import { availableSenders } from '../../src/lib/database/sender';
import { sendingDashboard, manageSending } from '../../src/lib/management/sending';
import { beginConsent, consumeConsent, saveMailbox } from '../../src/lib/google/connection';
import { readGrant } from '../../src/lib/google/mail';

process.env.AUTH_MODE='users';
process.env.PERSISTENCE_MODE='postgres';
process.env.AUTH_URL='http://localhost:3000';
process.env.AUTH_GOOGLE_ID='fictional.apps.googleusercontent.com';
process.env.AUTH_GOOGLE_SECRET=randomUUID();

const db=createTestDatabase();
after(async()=>{await db.$disconnect();await getDatabase().$disconnect();});

test('Google consent uses offline access, optional metadata and single-use session-bound PKCE',async()=>{
  const {workspace,user} = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(user.id,workspace.id,'account:manage',db);
  const session = {ctx,sessionId:randomUUID()};
  const {url,verifier} = await beginConsent(session,{replies:false});
  const params = new URL(url).searchParams;
  assert.equal(params.get('redirect_uri'),'http://localhost:3000/api/gmail/callback');
  assert.equal(params.get('access_type'),'offline');
  assert.match(params.get('scope')!,/gmail.send/);
  assert.doesNotMatch(params.get('scope')!,/gmail.metadata|gmail.readonly/);
  assert.ok(!url.includes(verifier));
  const state=params.get('state')!;
  await assert.rejects(consumeConsent({...session,sessionId:randomUUID()},state,verifier));
  await assert.rejects(consumeConsent(session,state,'different-browser'));
  assert.deepEqual(await consumeConsent(session,state,verifier),{replies:false});
  await assert.rejects(consumeConsent(session,state,verifier));
});

test('Gmail grants are encrypted, bound to one sender and disconnected locally',async()=>{
  const {workspace,user} = await createWorkspaceFixture(db);
  const ctx = await requireWorkspaceMembership(user.id,workspace.id,'account:manage',db);
  const choice = {replies:true};
  const grant = {email:'person@gmail.com',subject:randomUUID(),refreshToken:randomUUID(),replies:true};
  assert.equal(await saveMailbox(ctx,choice,{...grant,email:'custom@example.invalid'}),'personal');
  assert.equal(await saveMailbox(ctx,choice,grant),'connected');
  assert.equal(await saveMailbox(ctx,choice,grant),'duplicate');
  const account = await db.emailAccount.findFirstOrThrow({where:{workspaceId:workspace.id,provider:'GMAIL'}});
  assert.ok(!account.encryptedCredentials.includes(grant.refreshToken));
  assert.deepEqual(readGrant(account),grant);
  assert.throws(()=>readGrant({...account,workspaceId:randomUUID()}));
  assert.throws(()=>readGrant({...account,fromEmail:'other@gmail.com'}));
  assert.equal((await availableSenders(db,workspace.id)).some(s=>s.id===account.id),true);
  const dashboard = await sendingDashboard(ctx);
  assert.ok(!JSON.stringify(dashboard).includes(grant.refreshToken));
  assert.equal(dashboard.accounts.find(s=>s.id===account.id)?.replies,true);
  const target = {id:account.id,revision:account.revision,replies:false};
  assert.equal(await saveMailbox(ctx,target,{...grant,replies:false,subject:randomUUID()}),'mismatch');
  assert.equal(await saveMailbox(ctx,target,{...grant,replies:false}),'connected');
  assert.equal(await saveMailbox(ctx,target,{...grant,replies:false}),'mismatch');
  const raw = await encodeGmailMessage(account,{from:grant.email,to:'test@example.invalid',subject:'Synthetic',html:'<b>Fixture</b>'});
  assert.match(Buffer.from(raw,'base64url').toString(),/From: person@gmail.com/i);
  const updated = await db.emailAccount.findUniqueOrThrow({where:{id:account.id}});
  await manageSending(ctx,{action:'disconnect',confirm:true,id:account.id,revision:updated.revision});
  const removed = await db.emailAccount.findUniqueOrThrow({where:{id:account.id}});
  assert.throws(()=>readGrant(removed));
  assert.ok(!(await availableSenders(db,workspace.id)).some(s=>s.id===account.id));
});

test('Gmail replies require the campaign thread, correct recipient and reply reference',()=>{
  const original={id:'out',labelIds:['SENT'],payload:{headers:[{name:'Message-ID',value:'<sent@example.invalid>'}]}};
  const message=(address:string,ref='<sent@example.invalid>')=>({id:'in',labelIds:['INBOX'],payload:{headers:[
    {name:'From',value:address},{name:'In-Reply-To',value:ref},
  ]}});
  const check=(reply:ReturnType<typeof message>)=>matchingReply({id:'thread',messages:[original,reply]},'thread','out','person@example.invalid');
  assert.equal(check(message('Person <person@example.invalid>')),'in');
  assert.equal(check(message('person@example.invalid <other@example.invalid>')),undefined);
  assert.equal(check(message('person@example.invalid','<another@example.invalid>')),undefined);
  const auto=message('person@example.invalid');
  auto.payload.headers.push({name:'Auto-Submitted',value:'auto-replied'});
  assert.equal(check(auto),undefined);
});

test('Gmail API sends a MIME message and records one matching reply without loading a body',async t=>{
  const {workspace,user} = await createWorkspaceFixture(db);
  const workspaceId = workspace.id;
  const ctx = await requireWorkspaceMembership(user.id,workspaceId,'account:manage',db);
  const grant = {email:'fixture@gmail.com',subject:randomUUID(),refreshToken:randomUUID(),replies:true};
  await saveMailbox(ctx,{replies:true},grant);
  const account = await db.emailAccount.findFirstOrThrow({where:{workspaceId,provider:'GMAIL'}});
  const email='fixture@example.invalid';
  const contact=await db.contact.create({data:{workspaceId,email,normalizedEmail:email}});
  const campaign=await db.campaign.create({data:{workspaceId,requestKey:randomUUID(),contentHash:'c'.repeat(64),name:'Offline',status:'RUNNING',
    approvedFrom:grant.email,emailAccountId:account.id,subject:'Offline',htmlContent:'<p>Offline</p>'}});
  const recipient=await db.campaignRecipient.create({data:{
    workspaceId,campaignId:campaign.id,contactId:contact.id,normalizedEmail:email,consentAt:new Date(),status:'SENT',
  }});
  t.mock.method(auth.OAuth2.prototype,'refreshAccessToken',async()=>({credentials:{access_token:'synthetic'}}));
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch', async (path:string,init:RequestInit)=>{
    const url=new URL(path);
    calls.push(url.pathname);
    assert.equal(url.hostname,'gmail.googleapis.com');
    if (init.method==='POST') {
      const raw=JSON.parse(String(init.body)).raw;
      assert.match(Buffer.from(raw,'base64url').toString(),/To: fixture@example.invalid/);
      return Response.json({id:'sent',threadId:'thread'});
    }
    assert.equal(url.searchParams.get('format'),'metadata');
    return Response.json({id:'thread',messages:[
      {id:'sent',labelIds:['SENT'],payload:{headers:[{name:'Message-ID',value:'<test@localhost>'}]}},
      {id:'inbound',labelIds:['INBOX'],payload:{headers:[
        {name:'From',value:email},{name:'In-Reply-To',value:'<test@localhost>'},
      ]}},
    ]});
  });
  const provider=await gmailProvider(account);
  const result=await provider.send({from:grant.email,to:email,subject:'Offline',html:'<p>Offline</p>'});
  assert.equal(result.success,true);
  await db.emailJob.create({data:{
    workspaceId,campaignRecipientId:recipient.id,emailAccountId:account.id,status:'SENT',sentAt:new Date(),
    providerMessageId:result.messageId,gmailThreadId:result.gmailThreadId,
  }});
  assert.equal(await syncGmailReplies(workspaceId),1);
  assert.equal(await syncGmailReplies(workspaceId),0);
  assert.equal((await db.campaignRecipient.findUniqueOrThrow({where:{id:recipient.id}})).status,'REPLIED');
  assert.deepEqual(calls,['/gmail/v1/users/me/messages/send','/gmail/v1/users/me/threads/thread']);
});
