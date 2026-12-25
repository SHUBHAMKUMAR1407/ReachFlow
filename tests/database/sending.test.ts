import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {randomUUID,randomBytes} from 'node:crypto';
import {createTestDatabase,createWorkspaceFixture} from './fixtures';
import {getDatabase} from '../../src/lib/database/client';
import {requireWorkspaceMembership,AuthorizationError} from '../../src/lib/database/authorization';
import {manageSending,sendingDashboard} from '../../src/lib/management/sending';
import {decryptCredentials} from '../../src/lib/database/credentials';
import {availableSenders,checkSender} from '../../src/lib/database/sender';
import {smtpSecret,inspectDns,type Probes} from '../../src/lib/database/sender-probes';
import {recordProviderEvent} from '../../src/lib/database/events';
import {suppressEmail} from '../../src/lib/database/suppression';
import {claimEmailJob,beginEmailSend,completeEmailJob} from '../../src/lib/database/delivery';
import {processDatabaseEmailJob,type ProviderFactory} from '../../src/lib/database/processor';
import {composerData} from '../../src/lib/management/queries';

process.env.AUTH_MODE='users'; process.env.PERSISTENCE_MODE='postgres';
process.env.TENANT_EMAIL_HOST_ALLOWLIST='smtp.example.invalid';
process.env.TRACKING_SIGNING_SECRET=randomBytes(32).toString('hex');
process.env.NEXT_PUBLIC_BASE_URL='https://reachflow.example.invalid';
process.env.AWS_SES_REGION='us-east-1';

const db=createTestDatabase();
after(async()=>{await db.$disconnect();await getDatabase().$disconnect();});
const password='synthetic-phase13-'+randomUUID();
const smtp={name:'Support',provider:'SMTP',fromEmail:'team@example.invalid',fromName:'Example support',replyTo:'help@example.invalid',
  host:'smtp.example.invalid',port:587,pass:password,dailyLimit:50,perMinute:12};
async function fixture() {
  const f=await createWorkspaceFixture(db),workspaceId=f.workspace.id;
  const ctx=await requireWorkspaceMembership(f.user.id,workspaceId,'account:manage',db);
  let challenge='';
  const probes:Probes={
    async smtp(config){return config.pass===password && config.host===smtp.host;},
    async txt(host){
      if(host==='_reachflow.example.invalid')return [['reachflow-verify=',challenge]];
      if(host==='_dmarc.example.invalid')return [['v=DMARC1; p=quarantine']];
      if(host==='mail._domainkey.example.invalid')return [['v=DKIM1; k=ed25519; p='+Buffer.alloc(32,9).toString('base64')]];
      return [['v=spf1 include:example.invalid ~all']];
    },
    async ses(){return {code:'OK',rate:10,capacity:20,used:5,selectors:['publicselector']};},
    async cname(){return ['publicselector.dkim.amazonses.com.'];},
  };
  const request=(action:string,body:Record<string,unknown>={},prober=probes)=>manageSending(ctx,{...body,action},prober);
  const view=()=>sendingDashboard(ctx);
  const domain=await request('addDomain',{domain:'Example.invalid',selector:'mail'});
  const record=await db.sendingDomain.findUniqueOrThrow({where:{id:domain.id}});
  challenge=record.challenge;
  const account=await request('create',smtp);
  const sender=()=>db.emailAccount.findUniqueOrThrow({where:{id:account.id}});
  const change=async(action:string,values:Record<string,unknown>={},probe=probes)=>{
    const row=await sender();
    return request(action,{id:row.id,revision:row.revision,...(['deactivate','disconnect'].includes(action)?{confirm:true}:{}),...values},probe);
  };
  const check=()=>db.$transaction(tx=>checkSender(tx,ctx,account.id));
  const verify=async()=>{
    assert.equal((await change('test')).code,'OK');
    await request('verifyDomain',{id:domain.id,revision:1});
    await check();
  };
  const queue=async(number=1)=>{
    const email='offline-'+randomUUID()+'@example.invalid';
    const contact=await db.contact.create({data:{workspaceId,email,normalizedEmail:email}});
    const campaign=await db.campaign.create({data:{workspaceId,requestKey:randomUUID(),contentHash:'a'.repeat(64),name:'Test',status:'RUNNING',
      approvedFrom:smtp.fromEmail,emailAccountId:account.id,subject:'Synthetic',htmlContent:'<p>Test</p>'}});
    const recipient=await db.campaignRecipient.create({data:{workspaceId,campaignId:campaign.id,contactId:contact.id,normalizedEmail:email,consentAt:new Date()}});
    const jobs=await db.emailJob.createManyAndReturn({data:Array.from({length:number},(_,i)=>({
      workspaceId,campaignRecipientId:recipient.id,emailAccountId:account.id,stepKey:i?'next-'+i:'initial',
    }))});
    return {campaign,recipient,jobs,job:jobs[0]};
  };
  return {...f,ctx,workspaceId,account,domain,record,probes,request,change,sender,check,view,verify,queue};
}

test('SMTP connection requires a fresh challenge, protects the secret and returns safe fields only',async()=>{
  const f=await fixture();
  await assert.rejects(f.check());
  assert.equal((await availableSenders(db,f.workspaceId)).length,0);
  await f.verify();
  const a=await f.sender();
  assert.ok(!a.encryptedCredentials.includes(password));
  assert.equal(decryptCredentials<{smtp:{pass:string}}>(a.encryptedCredentials,f.workspaceId,a.id).smtp.pass,password);
  assert.throws(()=>decryptCredentials(a.encryptedCredentials,randomUUID(),a.id));
  assert.throws(()=>decryptCredentials(a.encryptedCredentials,f.workspaceId,randomUUID()));
  const dashboard=await f.view();
  assert.equal(dashboard.accounts[0].ready,true);
  assert.equal(dashboard.domains[0].ownership,true);
  assert.equal(dashboard.domains[0].proof,'reachflow-verify='+f.record.challenge);
  assert.doesNotMatch(JSON.stringify(dashboard),/encryptedCredentials|synthetic-phase13|credentialEnvelope|secretAccessKey|appPassword/);
  assert.doesNotMatch(JSON.stringify(await db.auditLog.findMany({where:{workspaceId:f.workspaceId}})),/synthetic-phase13|encryptedCredentials/);
  assert.equal((await db.auditLog.count({where:{workspaceId:f.workspaceId,action:'sender.test.OK'}})),1);
  assert.equal(await db.emailJob.count({where:{workspaceId:f.workspaceId}}),0);
});

test('failed DNS ownership, missing authentication, conflicting SPF and invalid selectors block eligibility',async()=>{
  const f=await fixture();
  await assert.rejects(f.request('addDomain',{domain:'https://host.invalid/a',selector:'smtp'}));
  await assert.rejects(f.request('addDomain',{domain:'host.invalid',selector:'bad.name'}));
  await assert.rejects(f.request('addDomain',{domain:'EXAMPLE.invalid',selector:'same'}));
  const checks=await inspectDns(f.record,{...f.probes,txt:async host=>host==='example.invalid'?[['v=spf1 +all'],['v=spf1 ~all']]:[['OTHER']]});
  assert.deepEqual(checks,{ownership:false,spf:false,dkim:false,dmarc:false});
  await f.change('test');
  await f.request('verifyDomain',{id:f.domain.id,revision:1},{...f.probes,txt:async()=>{throw Error('offline');}});
  await assert.rejects(f.check(),/domain/i);
  await f.request('verifyDomain',{id:f.domain.id,revision:3}).then(()=>assert.fail('stale proof accepted'),()=>{});
  await f.request('suspendDomain',{id:f.domain.id,revision:2,confirm:true});
  await assert.rejects(f.request('verifyDomain',{id:f.domain.id,revision:3}));
  await f.request('resumeDomain',{id:f.domain.id,revision:3,confirm:true});
  await db.sendingDomain.update({where:{id:f.domain.id},data:{checkedAt:new Date(0)}});
  await f.request('verifyDomain',{id:f.domain.id,revision:4},{...f.probes,txt:async host=>host.includes('domainkey')?[]:f.probes.txt(host)});
  await assert.rejects(f.check(),/DKIM/);
  await f.request('changeSelector',{id:f.domain.id,revision:5,selector:'another'});
  await assert.rejects(f.request('removeDomain',{id:f.domain.id,revision:6,confirm:true}));
  await f.change('disconnect');
  await f.request('removeDomain',{id:f.domain.id,revision:6,confirm:true});
  assert.equal((await f.view()).domains.length,0);
});

test('redacts probe errors, requires an approved mailbox and discards stale provider results',async()=>{
  const f=await fixture();
  for(const fields of [{host:'127.0.0.1'},{port:25},{user:'other@example.invalid'},{replyTo:'test@example.invalid\r\nBcc: other@example.invalid'},{fromName:'Bad\nFrom'},{source:'ENV'}]) {
    await assert.rejects(f.request('create',{...smtp,fromEmail:'second@example.invalid',...fields}));
  }
  const bad={...f.probes,smtp:async()=>{throw Object.assign(new Error(password),{code:'EAUTH'});}};
  const result=await f.change('test',{},bad);
  assert.equal(result.code,'SMTP_AUTH');
  assert.ok(!JSON.stringify(result).includes(password));
  const old=await f.sender();
  await f.change('edit',{...smtp,pass:'',user:undefined,host:undefined,port:undefined,name:'Updated'});
  assert.equal((await f.sender()).encryptedCredentials,old.encryptedCredentials);
  await assert.rejects(f.request('edit',{...smtp,id:f.account.id,revision:old.revision}));
  await f.change('edit',{...smtp,pass:password+'-replacement'});
  const replacement=await f.sender();
  assert.notEqual(replacement.encryptedCredentials,old.encryptedCredentials);
  assert.equal(replacement.verifiedAt,null);
  await assert.rejects(f.change('test',{}, {...f.probes,smtp:async()=>{
    await f.change('deactivate');return true;
  }}));
  await f.change('activate');
  assert.equal((await f.sender()).verifiedAt,null);
  await f.change('disconnect');
  assert.deepEqual(decryptCredentials((await f.sender()).encryptedCredentials,f.workspaceId,f.account.id),{disconnected:true});
  await assert.rejects(f.change('activate'));
});

test('account ownership, grants, revocation and administrator-only permissions are workspace scoped',async()=>{
  const f=await fixture(),other=await fixture();
  await assert.rejects(other.request('test',{id:f.account.id,revision:1}));
  await assert.rejects(other.request('verifyDomain',{id:f.domain.id,revision:1}));
  await assert.rejects(other.request('disconnect',{id:f.account.id,revision:1,confirm:true}));
  await f.verify();
  await f.change('default');
  assert.equal((await f.view()).accounts[0].preferred,true);
  await db.workspaceMember.update({where:{id:f.member.id},data:{role:'MEMBER'}});
  await assert.rejects(f.view(),AuthorizationError);
  await assert.rejects(f.change('deactivate'),AuthorizationError);
  await assert.rejects(f.request('policy',{limit:10,paused:true,confirm:true}),AuthorizationError);
  assert.equal((await availableSenders(db,f.workspaceId))[0].id,f.account.id);
  assert.equal((await availableSenders(db,other.workspaceId)).length,0);
});

test('default selection, verified composer admission and mocked worker preserve sender and reply-to',async()=>{
  const f=await fixture();
  await f.verify();await f.change('default');
  const {job,recipient}=await f.queue();
  assert.equal((await composerData(f.ctx)).accounts[0].id,f.account.id);
  let calls=0;
  const fake:ProviderFactory=()=>({async send(message){
    calls++;assert.equal(message.from,smtp.fromEmail);
    assert.equal(message.replyTo,smtp.replyTo);
    assert.match(message.html,/unsubscribe/i);
    return {success:true,messageId:'offline'};
  }});
  assert.equal((await processDatabaseEmailJob(job.id,fake,{useAI:false})).status,'sent');
  await processDatabaseEmailJob(job.id,fake,{useAI:false});
  assert.equal(calls,1);
  const other=await f.queue();
  await recordProviderEvent(job.deliveryId,{provider:'ses',providerEventId:randomUUID(),type:'BOUNCED'});
  await recordProviderEvent(other.job.deliveryId,{provider:'ses',providerEventId:randomUUID(),type:'COMPLAINED'});
  const report=await f.view();
  assert.equal(report.accounts[0].bounced,1);
  assert.equal(report.accounts[0].complained,1);
  assert.equal(report.accounts[0].sent,1);
  assert.equal(report.used,1);
  assert.ok(recipient.consentAt);
});

test('job admission rejects missing consent, expired proof, suppression and a concurrent disconnection',async()=>{
  const f=await fixture();await f.verify();
  const empty=await f.queue();
  await db.campaignRecipient.update({where:{id:empty.recipient.id},data:{consentAt:null}});
  const first=await claimEmailJob(empty.job.id);assert.ok(first?.leaseToken);
  assert.equal((await beginEmailSend(empty.job.id,first.leaseToken))?.status,'SUPPRESSED');
  const optout=await f.queue(),lease=await claimEmailJob(optout.job.id);assert.ok(lease?.leaseToken);
  await db.$transaction(tx=>suppressEmail(tx,f.workspaceId,optout.recipient.normalizedEmail,'UNSUBSCRIBE'));
  assert.equal((await beginEmailSend(optout.job.id,lease.leaseToken))?.status,'SUPPRESSED');
  const stale=await f.queue(),staleLease=await claimEmailJob(stale.job.id);assert.ok(staleLease?.leaseToken);
  await db.sendingDomain.update({where:{id:f.domain.id},data:{verifiedAt:new Date(0)}});
  assert.equal((await beginEmailSend(stale.job.id,staleLease.leaseToken))?.status,'FAILED');
  await db.sendingDomain.update({where:{id:f.domain.id},data:{checkedAt:new Date(0)}});
  await f.request('verifyDomain',{id:f.domain.id,revision:2});
  const queued=await f.queue(),pending=await claimEmailJob(queued.job.id);assert.ok(pending?.leaseToken);
  await f.change('disconnect');
  assert.equal(await beginEmailSend(queued.job.id,pending.leaseToken),null);
  assert.equal((await db.emailJob.findUniqueOrThrow({where:{id:queued.job.id}})).lastErrorCode,'SENDER_DISABLED');
  assert.equal((await availableSenders(db,f.workspaceId)).length,0);
});

test('two workers reserve the final workspace slot only once and quota deferrals do not consume attempts',async()=>{
  const f=await fixture();await f.verify();
  await f.request('policy',{limit:1,paused:false,confirm:true});
  const row=await f.queue(2);
  const claims=await Promise.all(row.jobs.map(j=>claimEmailJob(j.id)));
  assert.equal(claims.filter(Boolean).length,1);
  const held=await db.emailJob.findFirstOrThrow({where:{workspaceId:f.workspaceId,status:'PENDING'}});
  assert.equal(held.lastErrorCode,'WORKSPACE_LIMIT');assert.equal(held.attemptCount,0);
  const pending=claims.find(c=>!!c);assert.ok(pending?.leaseToken);
  await f.request('policy',{limit:3,paused:true,confirm:true});
  assert.equal((await beginEmailSend(pending.id,pending.leaseToken))?.status,'FAILED');
  await assert.rejects(f.check(),/suspended/i);
  await f.request('policy',{limit:3,paused:false,confirm:true});await f.check();
});

test('per-account rate, replacement fencing and late workspace grant checks',async()=>{
  const f=await fixture();await f.verify();
  const {jobs}=await f.queue(2);
  await f.change('edit',{provider:'SMTP',name:'Updated',fromName:'Team',fromEmail:smtp.fromEmail,perMinute:1});
  const old=await f.sender();
  const a=await claimEmailJob(jobs[0].id);assert.ok(a?.leaseToken);
  assert.equal(await claimEmailJob(jobs[1].id),null);
  assert.equal((await db.emailJob.findUniqueOrThrow({where:{id:jobs[1].id}})).lastErrorCode,'ACCOUNT_LIMIT');
  await f.change('edit',{...smtp,pass:password+'-rotated'});
  assert.equal((await beginEmailSend(a.id,a.leaseToken,old.revision))?.status,'FAILED');
  assert.equal((await availableSenders(db,f.workspaceId)).length,0);
});

test('SES grant is workspace specific and mock quota, sandbox and identity failures are fail-closed',async()=>{
  const f=await fixture();
  const ses={name:'SES test',provider:'SES',fromName:'SES demo',fromEmail:'ses@example.invalid'};
  await assert.rejects(f.request('create',ses));
  const grant=await db.integrationSetting.create({data:{workspaceId:f.workspaceId,provider:'ses',settingKey:'verified-sender',externalId:ses.fromEmail,active:true}});
  const created=await f.request('create',ses);
  await f.request('verifyDomain',{id:f.domain.id,revision:1});
  const row=()=>db.emailAccount.findUniqueOrThrow({where:{id:created.id}});
  const run=async(probe:Probes)=>{
    const a=await row();return f.request('test',{id:a.id,revision:a.revision},probe);
  };
  assert.equal((await run({...f.probes,cname:async()=>[]})).code,'SES_DKIM');
  assert.equal((await row()).verifiedAt,null);
  await db.emailAccount.update({where:{id:created.id},data:{checkedAt:new Date(0)}});
  assert.equal((await run({...f.probes,ses:async()=>({code:'SES_RESTRICTED'})})).code,'SES_RESTRICTED');
  await db.emailAccount.update({where:{id:created.id},data:{checkedAt:new Date(0)}});
  assert.equal((await run(f.probes)).code,'OK');
  assert.equal((await availableSenders(db,f.workspaceId))[0].id,created.id);
  assert.equal((await f.view()).accounts.find(a=>a.id===created.id)?.providerLimit,20);
  await db.integrationSetting.update({where:{id:grant.id},data:{active:false}});
  assert.equal((await availableSenders(db,f.workspaceId)).length,0);
  assert.ok(!JSON.stringify(await f.view()).includes('AWS_SECRET_ACCESS_KEY'));
});

test('identity policy changes are explicit, edits preserve ciphertext and default ordering, audit records are safe',async()=>{
  const f=await fixture();await f.verify();
  const alternate=await f.request('create',{...smtp,fromEmail:'alerts@example.invalid',name:'Alpha alerts'});
  await f.request('test',{id:alternate.id,revision:1});
  assert.equal((await availableSenders(db,f.workspaceId))[0].id,alternate.id);
  await f.change('default');
  assert.equal((await availableSenders(db,f.workspaceId))[0].id,f.account.id);
  await f.request('default',{id:alternate.id,revision:2});
  assert.equal((await availableSenders(db,f.workspaceId))[0].id,alternate.id);
  assert.equal(await db.emailAccount.count({where:{workspaceId:f.workspaceId,preferred:true}}),1);
  const stale=await f.sender();
  await assert.rejects(f.request('disconnect',{id:stale.id,revision:stale.revision}));
  await assert.rejects(f.request('deactivate',{id:stale.id,revision:stale.revision,confirm:'false'}));
  await assert.rejects(f.request('edit',{...smtp,id:stale.id,revision:stale.revision,awsSecretAccessKey:password}));
  await f.change('edit',{provider:'SMTP',fromEmail:smtp.fromEmail,name:'Alternate support',fromName:'Jo',replyTo:'helpdesk@example.invalid'});
  const latest=await f.sender();
  assert.equal(latest.encryptedCredentials,stale.encryptedCredentials);
  assert.equal(latest.replyTo,'helpdesk@example.invalid');
  assert.equal(latest.verifiedAt?.getTime(),stale.verifiedAt?.getTime());
  await f.change('deactivate');
  assert.ok(!(await availableSenders(db,f.workspaceId)).some(row=>row.id===stale.id));
  await f.change('activate');await assert.rejects(f.check(),/test/i);
  const history=(await f.view()).audits.map(a=>a.action);
  for(const action of ['sender.default','sender.edit','sender.deactivate','sender.activate'])assert.ok(history.includes(action));
});

test('SES remote daily headroom and provider reservations apply to queued messages before preparation',async()=>{
  const f=await fixture(),workspaceId=f.workspaceId;
  const email='alerts@example.invalid';
  await db.integrationSetting.create({data:{workspaceId,provider:'ses',settingKey:'verified-sender',externalId:email,active:true}});
  const ses=await f.request('create',{provider:'SES',fromEmail:email,name:'Shared SES'},f.probes);
  await f.request('verifyDomain',{id:f.domain.id,revision:1});
  assert.equal((await f.request('test',{id:ses.id,revision:1},{...f.probes,
    ses:async()=>({code:'OK',selectors:['publicselector'],capacity:2,used:1,rate:10})})).code,'OK');
  const {campaign,jobs}=await f.queue(2);
  await db.campaign.update({where:{id:campaign.id},data:{emailAccountId:ses.id,approvedFrom:email}});
  await db.emailJob.updateMany({where:{workspaceId},data:{emailAccountId:ses.id}});
  const claim=await claimEmailJob(jobs[0].id);
  assert.ok(claim?.leaseToken);
  assert.equal(await claimEmailJob(jobs[1].id),null);
  assert.equal((await db.emailJob.findUniqueOrThrow({where:{id:jobs[1].id}})).lastErrorCode,'SES_DAILY_LIMIT');
  const admission=await beginEmailSend(claim.id,claim.leaseToken);
  assert.equal(admission?.status,'SENDING');
  // No provider is involved. Store only a synthetic success to close this attempt.
  await completeEmailJob(claim.id,claim.leaseToken,'offline-quota');
  await db.emailJob.update({where:{id:jobs[1].id},data:{availableAt:new Date(0)}});
  assert.equal(await claimEmailJob(jobs[1].id),null);
});

test('address changes, stale verification and sender outages are blocked before provider handoff',async()=>{
  const f=await fixture();await f.verify();
  const queued=await f.queue(),claim=await claimEmailJob(queued.job.id);assert.ok(claim?.leaseToken);
  await db.contact.update({where:{id:queued.recipient.contactId},data:{email:'different@example.invalid',normalizedEmail:'different@example.invalid'}});
  assert.equal((await beginEmailSend(claim.id,claim.leaseToken))?.status,'SUPPRESSED');
  await db.emailAccount.update({where:{id:f.account.id},data:{checkedAt:new Date(0),verifiedAt:new Date(0)}});
  await assert.rejects(f.check(),/test/i);
  const code=await f.change('test',{}, {...f.probes,smtp:async()=>{throw Object.assign(new Error(password),{code:'ETLS'});}});
  assert.equal(code.code,'TLS');
  assert.equal((await availableSenders(db,f.workspaceId)).length,0);
  const {job}=await f.queue();
  let sent=0;
  const offline:ProviderFactory=()=>({async send(){sent++;return {success:true};}});
  await processDatabaseEmailJob(job.id,offline,{useAI:false});
  assert.equal(sent,0);
  assert.equal((await db.emailJob.findUniqueOrThrow({where:{id:job.id}})).status,'FAILED');
});

test('quota limits are strict on input and server-side SMTP caps cannot be raised by a workspace',async()=>{
  const f=await fixture();
  for(const wrong of [{dailyLimit:0},{dailyLimit:1.3},{perMinute:1500},{perMinute:'10'},{source:['ENV']},{host:'smtp.example.invalid:465'},{pass:'a\nmail'}]) {
    await assert.rejects(f.request('create',{...smtp,fromEmail:'alternative@example.invalid',...wrong}));
  }
  await f.verify();
  process.env.SMTP_DAILY_LIMIT='1';
  try {
    const {jobs}=await f.queue(2);
    assert.ok(await claimEmailJob(jobs[0].id));
    assert.equal(await claimEmailJob(jobs[1].id),null);
    const deferred=await db.emailJob.findUniqueOrThrow({where:{id:jobs[1].id}});
    assert.equal(deferred.lastErrorCode,'ACCOUNT_LIMIT');
    assert.equal(deferred.attemptCount,0);
  } finally {delete process.env.SMTP_DAILY_LIMIT;}
});

test('disabling a sender removes it from launch choices and expired domain health never authorises a new run',async()=>{
  const f=await fixture();await f.verify();await f.change('default');
  const row=await f.sender();
  assert.equal((await composerData(f.ctx)).accounts[0].fromEmail,smtp.fromEmail);
  const {job}=await f.queue();
  const claimed=await claimEmailJob(job.id);assert.ok(claimed?.leaseToken);
  await f.request('suspendDomain',{id:f.domain.id,revision:2,confirm:true});
  assert.equal((await beginEmailSend(job.id,claimed.leaseToken,row.revision))?.status,'FAILED');
  assert.equal((await composerData(f.ctx)).accounts.length,0);
  assert.equal((await f.sender()).preferred,null);
  await f.request('resumeDomain',{id:f.domain.id,revision:3,confirm:true});
  await assert.rejects(f.check(),/domain/i);
  assert.equal((await f.view()).domains[0].expires,null);
});

test('removing an active membership while a probe is pending cannot publish a connection result',async()=>{
  const f=await fixture();
  const probes:Probes={...f.probes,smtp:async()=>{
    await db.workspaceMember.update({where:{id:f.member.id},data:{role:'MEMBER'}});
    return true;
  }};
  await assert.rejects(f.change('test',{},probes),AuthorizationError);
  assert.equal((await f.sender()).verifiedAt,null);
  assert.equal((await f.sender()).checkedAt,null);
});

test('server-backed operator SMTP uses deployment placeholders and keeps credentials out of saved envelopes',async()=>{
  const f=await fixture();
  const previous=process.env.AUTH_MODE;
  try {
    process.env.AUTH_MODE='operator';
    const vars={SMTP_USER:'operations@example.invalid',SMTP_PASS:password,SMTP_PORT:'587',SMTP_HOST:smtp.host};
    const account={...(await f.sender()),source:'ENV',fromEmail:vars.SMTP_USER};
    const env={...process.env,...vars};
    const original=process.env;
    try{
      process.env=env;
      const config=smtpSecret(account);
      assert.equal(config.user,vars.SMTP_USER);
      assert.equal(config.port,587);
      assert.equal(await f.probes.smtp(config),true);
      const created=await f.request('create',{name:'Operator relay',source:'ENV',provider:'SMTP',fromEmail:vars.SMTP_USER,fromName:'Operator'});
      const value=await db.emailAccount.findUniqueOrThrow({where:{id:created.id}});
      assert.equal(value.source,'ENV');
      assert.ok(!value.encryptedCredentials.includes(password));
      assert.ok(!JSON.stringify(await f.view()).includes(password));
      process.env.AUTH_MODE='users';
      assert.throws(()=>smtpSecret(account),/operator/i);
    } finally {process.env=original;}
  }finally{if(previous)process.env.AUTH_MODE=previous;else delete process.env.AUTH_MODE;}
});

test('personal Gmail authorises only the authenticated mailbox and invalidates changes', async () => {
  const before = process.env.TENANT_EMAIL_HOST_ALLOWLIST;
  process.env.TENANT_EMAIL_HOST_ALLOWLIST = smtp.host + ',smtp.gmail.com';
  try {
    const f = await fixture();
    const address = 'sender.' + randomUUID().replaceAll('-', '').slice(0, 10) + '@gmail.com';
    const gmail = { name: 'Personal Gmail', provider:'SMTP', fromEmail: address, pass:'abcd efgh ijkl mnop' };
    for (const override of [{host:smtp.host}, {user:'other@gmail.com'}, {port:587}, {replyTo:'other@gmail.com'}]) {
      await assert.rejects(f.request('create', {...gmail,...override}));
    }
    const id = (await f.request('create',gmail)).id;
    const sender = () => db.emailAccount.findUniqueOrThrow({where:{id}});
    const check = () => db.$transaction(tx=>checkSender(tx,f.ctx,id));
    const probe = async (valid: boolean) => {
      // Simulate the end of the cooldown on this disposable account.
      const row = await db.emailAccount.update({ where: { id }, data: { checkedAt: new Date(Date.now() - 11000) } });
      return f.request('test',{id,revision:row.revision},{
        ...f.probes,
        smtp: async config => valid && config.user===address && config.host==='smtp.gmail.com' &&
          config.port===465 && config.pass==='abcdefghijklmnop',
      });
    };
    await assert.rejects(check(),/test required/i);
    assert.equal((await probe(false)).code,'SMTP_AUTH');
    await assert.rejects(check());
    assert.equal((await probe(true)).code, 'GMAIL_OK');
    assert.equal((await check()).fromEmail,address);
    const dashboard = await f.view();
    assert.ok(dashboard.gmailEnabled);
    assert.ok(dashboard.accounts.find(a=>a.id===id)?.ready);
    assert.ok(!JSON.stringify(dashboard).includes('abcdefghijklmnop'));
    assert.ok(!dashboard.domains.some(domain=>domain.name==='gmail.com'));
    assert.deepEqual((await availableSenders(db,f.workspaceId)).map(a=>a.fromEmail),[address]);
    await assert.rejects(f.check(),/Domain verification/);
    await db.workspace.update({where:{id:f.workspaceId}, data:{sendingPaused:true}});
    await assert.rejects(check(),/suspended|paused/i);
    await db.workspace.update({where:{id:f.workspaceId}, data:{sendingPaused:false}});
    process.env.TENANT_EMAIL_HOST_ALLOWLIST=smtp.host;
    await assert.rejects(check(),/unavailable/i);
    process.env.TENANT_EMAIL_HOST_ALLOWLIST=smtp.host+',smtp.gmail.com';
    await db.emailAccount.update({where:{id},data:{checkCode:'OK'}});
    await assert.rejects(check());
    await probe(true);
    await db.emailAccount.update({where:{id},data:{verifiedAt:new Date(Date.now()-86400001)}});
    await assert.rejects(check());
    await probe(true);
    const row = await sender();
    await f.request('edit',{...gmail,id,revision:row.revision,pass:'replacement-password'});
    await assert.rejects(check(),/test required/i);
    await assert.rejects(f.request('test',{id,revision:row.revision}));
    await probe(false);
    await assert.rejects(check());
  } finally {
    process.env.TENANT_EMAIL_HOST_ALLOWLIST = before;
  }
});
