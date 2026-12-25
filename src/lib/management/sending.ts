import { readGrant } from '@/lib/google/mail';
import 'server-only';
import { googleSetup } from '@/lib/google/config';
import { gmailHost, gmailPort, gmailSender, connectionPassed } from '@/lib/gmail';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, EmailAccount } from '@/generated/prisma/client';
import { getAuthMode } from '@/lib/auth/mode';
import { assertTenantEmailHost } from '@/lib/auth/email-policy';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import { encryptCredentials } from '@/lib/database/credentials';
import { checkSender, eligibility, grantValid, senderLock } from '@/lib/database/sender';
import { addressName, domainName, inspectDns, senderProbe, senderDomain, providerProbes, type Probes } from '@/lib/database/sender-probes';
import { audit } from './campaigns';
import { id, integer, object, text, ManagementError } from './validation';

type Tx=Prisma.TransactionClient;
const invalid='This record changed or is unavailable. Refresh and retry.';
function ensure(condition:unknown,message=invalid):asserts condition {
  if(!condition)throw new ManagementError(message);
}
function clean(value:unknown,max:number) {
  const name=text(value,max);
  ensure(!/[\r\n<>"]/.test(name),'Use a single line without quotes or angle brackets.');
  return name;
}
async function domainRow(tx:Tx,workspaceId:string,record:Record<string,unknown>) {
  const row=await tx.sendingDomain.findFirst({where:{workspaceId,id:id(record.id)}});
  ensure(row && row.revision===integer(record.revision));
  return row;
}
async function senderRow(tx:Tx,workspaceId:string,record:Record<string,unknown>) {
  const row=await tx.emailAccount.findFirst({where:{workspaceId,id:id(record.id)}});
  ensure(row && !row.disconnectedAt && row.revision===integer(record.revision));
  return row;
}

async function configure(tx:Tx,ctx:WorkspaceContext,body:Record<string,unknown>,existing?:EmailAccount) {
  const workspaceId=ctx.workspaceId,accountId=existing?.id??randomUUID();
  const provider=body.provider;
  ensure(existing?.provider !== 'GMAIL','Use Reconnect Gmail to change Google access.');
  ensure(provider==='SMTP'||provider==='SES','Choose SMTP or AWS SES.');
  ensure(!existing||existing.provider===provider,'Changing providers requires a separate account.');
  const source=body.source??existing?.source??'STORED';
  ensure(typeof source==='string' && ['STORED','ENV'].includes(source) && (!existing||source===existing.source),'Unknown credential source.');
  const fromEmail=addressName(body.fromEmail??body.user);
  const fromName=clean(body.fromName||body.name,100);
  const replyTo=body.replyTo?addressName(body.replyTo):null;
  const gmail = gmailSender({ provider, source, fromEmail });
  if (gmail) {
    ensure(!replyTo || replyTo === fromEmail, 'Use the same Gmail address for replies.');
    ensure(body.host === undefined || body.host === gmailHost, 'Use the Gmail option to connect this mailbox.');
    ensure(body.port === undefined || body.port === gmailPort, 'Use the Gmail option to connect this mailbox.');
  }
  const name=clean(body.name,100);
  const dailyLimit=integer(body.dailyLimit??existing?.dailyLimit??250,1,100000);
  const perMinute=integer(body.perMinute??existing?.perMinute??30,1,1000);
  ensure(!await tx.emailAccount.findFirst({where:{workspaceId,provider,fromEmail,disconnectedAt:null,...(existing?{id:{not:accountId}}:{})}}),
    'That sender already exists. Edit its settings instead.');
  let encryptedCredentials=existing?.encryptedCredentials;
  let changed=!existing || existing.fromEmail!==fromEmail;
  if(provider==='SMTP' && source==='STORED'){
    if(body.pass!==undefined && body.pass!==''){
      ensure(typeof body.pass==='string' && !/[\r\n\0]/.test(body.pass) && !!body.pass.trim() && body.pass.length<=2000,'Enter a valid SMTP password.');
      const host=gmail ? gmailHost : domainName(body.host);
      const port=gmail ? gmailPort : integer(body.port,1,65535);
      try {assertTenantEmailHost(host,port,'smtp');}catch{throw new ManagementError('SMTP host or port is outside the deployment allowlist. Ask your administrator.');}
      const user=addressName(body.user||fromEmail);
      ensure(user===fromEmail,'The login must match the authorised SMTP mailbox.');
      const pass = gmail ? body.pass.replaceAll(' ', '') : body.pass;
      ensure(pass.length > 0, 'Enter an app password.');
      encryptedCredentials=encryptCredentials({smtp:{host,port,user,pass}},workspaceId,accountId);
      changed=true;
    } else {
      ensure(existing && !changed && !body.host && !body.user,'Provide SMTP credentials to connect or change the login.');
    }
  } else {
    ensure(!body.pass && !body.user && !body.host && !body.port,'Use platform credentials only.');
    ensure(provider!=='SES'||source==='STORED','SES uses the authorised platform identity.');
    if(provider==='SES') {
      ensure(await grantValid(tx,workspaceId,fromEmail),'An administrator must authorise the SES sender and region.');
      if(changed||body.reconnect===true) {
        encryptedCredentials=encryptCredentials({ses:{region:process.env.AWS_SES_REGION,configurationSetName:process.env.AWS_SES_CONFIGURATION_SET}},workspaceId,accountId);
        changed=true;
      }
    } else {
      ensure(getAuthMode()==='operator','The environment sender is reserved for operator mode.');
      ensure(process.env.SMTP_PASS && process.env.SMTP_HOST && process.env.SMTP_USER &&
        [process.env.SMTP_USER,process.env.EMAIL_SENDER_ADDRESS].some(address=>address?.toLowerCase()===fromEmail),'Configure SMTP on the server first.');
      encryptedCredentials=encryptCredentials({source:'ENV'},workspaceId,accountId);
      changed=true;
    }
  }
  ensure(encryptedCredentials,'Configure sender credentials.');
  // Editing an identity invalidates all prior proof. Never reuse a check from an older revision.
  const data={name,provider:provider as 'SMTP'|'SES',source:String(source),fromEmail,fromName,replyTo,dailyLimit,perMinute,encryptedCredentials,
    ...(changed?{verifiedAt:null,checkedAt:null,checkCode:null,providerLimit:null,providerUsed:null,providerRate:null,signingTokens:[],preferred:null}:{}),
  };
  if(existing)await tx.emailAccount.update({where:{id:existing.id},data:{...data,revision:{increment:1}}});
  else await tx.emailAccount.create({data:{...data,id:accountId,workspaceId,active:true}});
  return accountId;
}

export async function manageSending(ctx:WorkspaceContext,input:unknown,probes:Probes=providerProbes) {
  const body=object(input),action=text(body.action??'create',32),workspaceId=ctx.workspaceId,db=getDatabase();
  const fields:Record<string,string[]>={
    configure:['provider','source','name','fromName','fromEmail','replyTo','pass','host','port','user','dailyLimit','perMinute','reconnect'],
    policy:['paused','limit','confirm'],addDomain:['domain','selector'],changeSelector:['selector'],
  };
  const allowed=action==='create'||action==='edit'?fields.configure:fields[action]||['confirm'];
  ensure(Array.isArray(allowed)&&Object.keys(body).every(key=>['action','id','revision'].includes(key)||allowed.includes(key)),
    'Unexpected sending setting.');
  if(body.reconnect!==undefined)ensure(typeof body.reconnect==='boolean','Choose a valid credential update.');
  await requirePermission(ctx,'account:manage',db);
  // External calls happen only on explicit tests, outside transactions. Lock and
  // re-read the version and live membership before persisting the result.
  const result=action==='test'||action==='verifyDomain'?await db.$transaction(async tx=>{
    await requirePermission(ctx,'account:manage',tx);
    if(action==='verifyDomain') {
      const domain=await domainRow(tx,workspaceId,body);
      ensure(!domain.suspended,'Resume domain checks first.');
      ensure(!domain.checkedAt || Date.now()-domain.checkedAt.getTime()>=10000,'Wait ten seconds between DNS checks.');
      return {domain};
    }
    const account=await senderRow(tx,workspaceId,body);
    ensure(!account.checkedAt || Date.now()-account.checkedAt.getTime()>=10000,'Wait ten seconds between tests.');
    ensure(account.active,'Enable this sender before testing.');
    if(account.provider==='SES')ensure(await grantValid(tx,workspaceId,account.fromEmail),'SES sender grant is unavailable.');
    return {account};
  }):null;
  const proof=result?.domain?await inspectDns(result.domain,probes):null;
  const receipt=result?.account?await senderProbe(result.account,probes):null;
  return db.$transaction(async tx=>{
    await requirePermission(ctx,'account:manage',tx);
    await senderLock(tx,workspaceId);
    const now=new Date();
    let entity='EmailAccount',recordId=workspaceId;
    if(action==='create'||action==='edit'){
      recordId=await configure(tx,ctx,body,action==='edit'?await senderRow(tx,workspaceId,body):undefined);
    }else if(action==='policy'){
      const limit=integer(body.limit,1,100000);
      ensure(typeof body.paused==='boolean' && body.confirm===true,'Confirm workspace sending changes.');
      await tx.workspace.update({where:{id:workspaceId},data:{sendingPaused:body.paused,dailySendLimit:limit}});
      entity='Workspace';
    }else if(action==='addDomain'){
      const name=domainName(body.domain),selector=text(body.selector,63).toLowerCase();
      ensure(/^[a-z0-9][a-z0-9-]{0,62}$/.test(selector),'Enter one DKIM selector.');
      ensure(!await tx.sendingDomain.findFirst({where:{workspaceId,name}}),'This domain is already registered in this workspace.');
      const domain=await tx.sendingDomain.create({data:{workspaceId,name,selector,challenge:randomBytes(24).toString('hex')}});
      recordId=domain.id; entity='SendingDomain';
    }else if(['verifyDomain','suspendDomain','resumeDomain','changeSelector','removeDomain'].includes(action)){
      const domain=await domainRow(tx,workspaceId,body);
      entity='SendingDomain'; recordId=domain.id;
      const update={revision:{increment:1},verifiedAt:null as Date|null};
      const attached={workspaceId,fromEmail:{endsWith:'@'+domain.name},disconnectedAt:null};
      if(action==='removeDomain'){
        ensure(body.confirm===true,'Confirm domain removal.');
        ensure(!await tx.emailAccount.count({where:attached}),'Disconnect or move all senders on this domain first.');
        await tx.sendingDomain.delete({where:{id:recordId}});
      }else if(action==='verifyDomain'){
        ensure(proof && !domain.suspended,'Resume domain checks first.');
        if(proof.ownership && proof.spf && proof.dmarc)update.verifiedAt=now;
        await tx.sendingDomain.update({where:{id:recordId},data:{...update,records:proof,checkedAt:now}});
      }else if(action==='changeSelector'){
        const selector=text(body.selector,63).toLowerCase();
        ensure(/^[a-z0-9][a-z0-9-]{0,62}$/.test(selector),'Enter one DKIM selector.');
        await tx.sendingDomain.update({where:{id:recordId},data:{...update,selector,records:{}}});
      }else{
        ensure(body.confirm===true,'Confirm this domain change.');
        await tx.sendingDomain.update({where:{id:recordId},data:{...update,suspended:action==='suspendDomain'}});
      }
      if(!update.verifiedAt)await tx.emailAccount.updateMany({where:attached,data:{preferred:null,revision:{increment:1}}});
    }else {
      const account=await senderRow(tx,workspaceId,body);
      recordId=account.id;
      const revision={increment:1};
      const where={id:recordId};
      if(action==='test'){
        ensure(receipt && account.active);
        const ok=connectionPassed(receipt.code);
        await tx.emailAccount.update({where,data:{
          revision,checkedAt:now,verifiedAt:ok?now:null,checkCode:receipt.code,
          ...(ok?{}:{preferred:null}),signingTokens:receipt.selectors??[],
          providerLimit:receipt.capacity??null,providerUsed:receipt.used??null,providerRate:receipt.rate??null,
        }});
      }else if(action==='default'){
        await checkSender(tx,ctx,recordId);
        await tx.emailAccount.updateMany({where:{workspaceId,preferred:true},data:{preferred:null,revision:{increment:1}}});
        await tx.emailAccount.update({where,data:{preferred:true,revision}});
      }else if(action==='deactivate'||action==='disconnect'){
        ensure(body.confirm===true,'Confirm this sender change.');
        await tx.emailAccount.update({where,data:{revision,active:false,preferred:null,
          ...(action==='disconnect'?{disconnectedAt:now,verifiedAt:null,encryptedCredentials:encryptCredentials({disconnected:true},workspaceId,account.id),checkCode:'DISCONNECTED',signingTokens:[]}:{}),
        }});
      }else if(action==='activate'){
        ensure(!account.active,'Sender is already active.');
        await tx.emailAccount.update({where,data:{active:true,revision,verifiedAt:null,checkCode:null}});
      }else throw new ManagementError('Unsupported sending operation.');
      if(action==='disconnect'||action==='deactivate') {
        const scoped={workspaceId,emailAccountId:recordId};
        await tx.deliveryAttempt.updateMany({where:{workspaceId,status:'CLAIMED',emailJob:scoped},
          data:{status:'FAILED',completedAt:now,errorCode:'SENDER_DISABLED'}});
        await tx.emailJob.updateMany({where:{...scoped,status:{in:['PENDING','RETRY','CLAIMED']}},
          data:{status:'FAILED',lastErrorCode:'SENDER_DISABLED',leaseToken:null,leaseExpiresAt:null}});
      }
    }
    await audit(tx,ctx,'sender.'+action+(receipt?'.'+receipt.code:''),entity,recordId);
    return {id:recordId,code:receipt?.code,proof};
  },{timeout:15000});
}

export async function sendingDashboard(ctx:WorkspaceContext) {
  const db=getDatabase(),workspaceId=ctx.workspaceId;
  return db.$transaction(async tx=>{
    await requirePermission(ctx,'account:manage',tx);
    const now=new Date(),since=new Date(+now-86400000),from=new Date(+now-30*86400000);
    const [policy,accounts,domains,usage,signals,audits,backlog]=await Promise.all([
      tx.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{dailySendLimit:true,sendingPaused:true}}),
      tx.emailAccount.findMany({where:{workspaceId},orderBy:{createdAt:'desc'}}),
      tx.sendingDomain.findMany({where:{workspaceId},orderBy:{name:'asc'}}),
      tx.$queryRaw<{id:string;used:number}[]>`
        SELECT j."emailAccountId" as id,count(*)::int AS used
        FROM "DeliveryAttempt" a JOIN "EmailJob" j ON a."emailJobId"=j.id AND j."workspaceId"=a."workspaceId"
        WHERE j."workspaceId"=${workspaceId}::uuid AND (a.status='CLAIMED' OR a."providerCalledAt">=${since})
        GROUP BY 1`,
      tx.$queryRaw<{id:string;sent:number;bounced:number;complained:number;delivered:number;failed:number;uncertain:number}[]>`
        SELECT j."emailAccountId" id,count(distinct j.id) filter(where j.status='SENT')::int sent,
          count(distinct j.id) filter(where e.type='BOUNCED')::int bounced,
          count(distinct j.id) filter(where e.type='COMPLAINED')::int complained,
          count(distinct j.id) filter(where e.type='DELIVERED' and e.provider='ses')::int delivered,
          count(distinct j.id) filter(where j.status='FAILED')::int failed,
          count(distinct j.id) filter(where j.status='UNCERTAIN')::int uncertain
        FROM "EmailJob" j LEFT JOIN "EmailEvent" e ON e."workspaceId"=j."workspaceId" AND e."emailJobId"=j.id AND e."occurredAt"<=${now}
        WHERE j."workspaceId"=${workspaceId}::uuid AND coalesce(j."sentAt",j."updatedAt")>=${from}
        GROUP BY 1`,
      tx.auditLog.findMany({where:{workspaceId,action:{startsWith:'sender.'}},take:40,orderBy:{createdAt:'desc'},
        select:{id:true,action:true,entityId:true,createdAt:true}}),
      tx.emailJob.groupBy({by:['emailAccountId'],where:{workspaceId,status:{in:['PENDING','RETRY','CLAIMED']}},_count:true}),
    ]);
    // Expose just the capability, never the deployment allowlist.
    let gmailEnabled = false;
    try {
      assertTenantEmailHost(gmailHost, gmailPort, 'smtp');
      gmailEnabled = true;
    } catch { /* Other providers remain available. */ }
    const google = googleSetup();
    const statuses=[];
    for(const account of accounts) {
      const {id,name,active,fromEmail,fromName,replyTo,provider,source,preferred,checkedAt,verifiedAt,revision,
        checkCode,disconnectedAt,dailyLimit,perMinute,providerRate,providerLimit,providerUsed}=account;
      const domain=senderDomain(fromEmail);
      const state=await eligibility(tx,account,domains.find(d=>d.name===domain),policy.sendingPaused,now);
      const metrics=signals.find(row=>row.id===id);
      const used=usage.find(row=>row.id===id)?.used||0;
      let replies = false;
      if (provider === 'GMAIL' && !disconnectedAt) {
        try { replies = readGrant(account).replies; } catch { /* Show reconnect status. */ }
      }
      statuses.push({replies,gmail:gmailSender(account),id,name,active,fromEmail,fromName,replyTo,provider,source,preferred,revision,state,
        checkedAt:checkedAt?.toISOString(),verifiedAt:verifiedAt?.toISOString(),checkCode,
        disconnected:!!disconnectedAt,dailyLimit,perMinute,providerRate,providerLimit,providerUsed,used,
        pending:backlog.find(row=>row.emailAccountId===id)?._count||0,
        ready:state==='Ready',domain,sent:metrics?.sent||0,delivered:metrics?.delivered||0,
        bounced:metrics?.bounced||0,complained:metrics?.complained||0,failed:metrics?.failed||0,uncertain:metrics?.uncertain||0});
    }
    return {
      google,gmailEnabled,asOf:now.toISOString(),policy,used:usage.reduce((sum,row)=>sum+row.used,0),accounts:statuses,operator:getAuthMode()==='operator',
      domains:domains.map(row=>{
        const {id,name,selector,revision,suspended,checkedAt,verifiedAt,challenge}=row;
        const records=(row.records||{}) as Record<string,unknown>;
        const selectors=[...new Set(accounts.filter(a=>a.provider==='SES'&&!a.disconnectedAt&&senderDomain(a.fromEmail)===name)
          .flatMap(a=>a.signingTokens).filter(s=>/^[a-z0-9]{1,63}$/i.test(s)))];
        return {id,name,selector,revision,suspended,expires:verifiedAt?new Date(+verifiedAt+7*86400000).toISOString():null,checkedAt:checkedAt?.toISOString(),verifiedAt:verifiedAt?.toISOString(),
          ownership:records.ownership===true,dkim:records.dkim===true,spf:records.spf===true,dmarc:records.dmarc===true,
          proof:'reachflow-verify='+challenge,selectors};
      }),
      audits:audits.map(log=>({id:log.id,date:log.createdAt.toISOString(),action:log.action,
        name:accounts.find(a=>a.id===log.entityId)?.name||domains.find(d=>d.id===log.entityId)?.name||'Workspace'})),
    };
  },{isolationLevel:'RepeatableRead',timeout:15000});
}
export type SendingDashboard = Awaited<ReturnType<typeof sendingDashboard>>;
