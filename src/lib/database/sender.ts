import 'server-only';
import { gmailSender, gmailCheck, gmailTokenCheck } from '@/lib/gmail';
import type { EmailAccount, SendingDomain, Prisma } from '@/generated/prisma/client';
import type { DatabaseSession } from './authorization';
import { decryptCredentials } from './credentials';
import { ManagementError } from '@/lib/management/validation';
import { googleSetup } from '@/lib/google/config';
import { readGrant } from '@/lib/google/mail';
import { getAuthMode } from '@/lib/auth/mode';
import { senderDomain, proofLifetime, probeLifetime, smtpSecret } from './sender-probes';

type Tx=Prisma.TransactionClient;
export type SafeSender=Pick<EmailAccount,'id'|'name'|'provider'|'fromEmail'>;

// Serialise sender edits, reservations and final admission within a workspace.
export async function senderLock(tx:Tx,workspaceId:string) {
  await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE id=${workspaceId}::uuid FOR UPDATE`;
}
export async function grantValid(db:DatabaseSession,workspaceId:string,address:string) {
  if(!process.env.AWS_SES_REGION) return false;
  if(getAuthMode()==='operator')return process.env.EMAIL_SENDER_ADDRESS?.toLowerCase()===address;
  const grant=await db.integrationSetting.findUnique({where:{workspaceId_provider_settingKey:{
    workspaceId,provider:'ses',settingKey:'verified-sender',
  }},select:{active:true,externalId:true}});
  return grant?.active===true && grant.externalId?.toLowerCase()===address;
}
export function domainReady(record:SendingDomain|undefined|null,now:Date) {
  return !!record && !record.suspended && !!record.verifiedAt && +record.verifiedAt>+now-proofLifetime;
}

export async function eligibility(db:DatabaseSession,account:EmailAccount,domain:SendingDomain|undefined|null,paused:boolean,now=new Date()) {
  if(account.disconnectedAt)return 'Disconnected';
  if(!account.active)return 'Inactive';
  if(paused)return 'Workspace suspended';
  if(domain?.suspended)return 'Domain suspended';
  if (account.provider === 'GMAIL') {
    if (!account.verifiedAt || account.checkCode !== gmailTokenCheck) return 'Reconnect Gmail';
    if (!googleSetup().configured) return 'Google setup required';
    try { readGrant(account); }
    catch { return 'Reconnect Gmail'; }
    return 'Ready';
  }
  // Only the authenticated personal mailbox is eligible. This never grants a domain identity.
  if (gmailSender(account)) {
    if (!account.verifiedAt || account.checkCode !== gmailCheck || +account.verifiedAt > +now ||
        +account.verifiedAt <= +now - probeLifetime)
      return 'Connection test required';
    try { smtpSecret(account); }
    catch { return 'Configuration unavailable'; }
    return 'Ready';
  }
  if(!domainReady(domain,now))return 'Domain verification required';
  if(account.provider==='SMTP'&&!(domain?.records as Record<string,unknown>)?.dkim)return 'SMTP DKIM required';
  if(!account.verifiedAt || account.checkCode!=='OK' || +account.verifiedAt<=+now-probeLifetime)
    return 'Connection test required';
  try {
    if(account.fromEmail!==account.fromEmail.trim().toLowerCase() || !domain || domain.name!==senderDomain(account.fromEmail))
      return 'Sender mismatch';
    if(account.provider==='SMTP')smtpSecret(account);
    else {
      const {ses}=decryptCredentials<{ses:{region:string}}>(account.encryptedCredentials,account.workspaceId,account.id);
      if(!await grantValid(db,account.workspaceId,account.fromEmail)||ses.region!==process.env.AWS_SES_REGION)
        return 'SES authorisation unavailable';
      if(!account.providerLimit||!account.providerRate||account.providerUsed===null)return 'SES quota unavailable';
    }
  } catch {return 'Configuration unavailable';}
  return 'Ready';
}
export async function checkSender(tx:Tx,ctx:{workspaceId:string},accountId:string) {
  const workspaceId=ctx.workspaceId;
  const account=await tx.emailAccount.findFirst({where:{id:accountId,workspaceId,active:true}});
  if(!account)throw new ManagementError('Select an active sender');
  const workspace=await tx.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{sendingPaused:true,deletedAt:true}});
  const domain=await tx.sendingDomain.findUnique({where:{workspaceId_name:{workspaceId,name:senderDomain(account.fromEmail)}}});
  const state=await eligibility(tx,account,domain,workspace.deletedAt !== null || workspace.sendingPaused);
  if(state!=='Ready')throw new ManagementError(state+'. Review Sending accounts.');
  return account;
}

/** Explicit projection only. Never return encrypted or decrypted configuration to a client. */
export async function availableSenders(db:DatabaseSession,workspaceId:string):Promise<SafeSender[]> {
  const [accounts,domains,workspace]=await Promise.all([
    db.emailAccount.findMany({where:{workspaceId,active:true,disconnectedAt:null,verifiedAt:{not:null}},
      orderBy:[{preferred:{sort:'desc',nulls:'last'}},{name:'asc'},{id:'asc'}]}),
    db.sendingDomain.findMany({where:{workspaceId}}),
    db.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{sendingPaused:true}}),
  ]);
  const results:SafeSender[]=[];
  for(const account of accounts) {
    const {id,name,provider,fromEmail}=account;
    if(await eligibility(db,account,domains.find(d=>d.name===senderDomain(fromEmail)),workspace.sendingPaused)==='Ready'){
      results.push({id,name,provider,fromEmail});
    }
  }
  return results;
}

// The reservation lives in the existing attempt ledger. Count a claim until it is
// released or consumed, and include ambiguous admissions in rolling totals.
export async function senderCapacity(tx:Tx,account:EmailAccount,now:Date,reserved=false) {
  const {workspaceId}=account;
  const workspace=await tx.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{dailySendLimit:true,sendingPaused:true}});
  const isSes=account.provider==='SES';
  if(workspace.sendingPaused&&!reserved)return 'WORKSPACE_PAUSED';
  if(isSes)await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('reachflow-ses-quota',0))::text`;
  const since=(seconds:number)=>({OR:[{status:'CLAIMED' as const},{providerCalledAt:{gte:new Date(+now-1000*seconds)}}]});
  const local={workspaceId,emailJob:{workspaceId,emailAccountId:account.id}};
  const [workspaceDay,senderDay,senderMinute]=await Promise.all([
    tx.deliveryAttempt.count({where:{workspaceId,...since(86400)}}),
    tx.deliveryAttempt.count({where:{...local,...since(86400)}}),
    tx.deliveryAttempt.count({where:{...local,...since(60)}}),
  ]);
  const ceiling=(name:string,maximum:number)=>{
    const value=process.env[name];
    if(value===undefined||value==='')return maximum;
    const limit=Number(value);
    return Number.isSafeInteger(limit)&&limit>0?Math.min(maximum,limit):0;
  };
  const daily=isSes?account.dailyLimit:ceiling('SMTP_DAILY_LIMIT',account.dailyLimit);
  const minute=isSes?account.perMinute:ceiling('SMTP_PER_MINUTE',account.perMinute);
  const includeCurrent=reserved?1:0;
  if(workspaceDay>=workspace.dailySendLimit+includeCurrent)return 'WORKSPACE_LIMIT';
  if(senderDay>=daily+includeCurrent||senderMinute>=minute+includeCurrent)return 'ACCOUNT_LIMIT';
  if(isSes && account.providerLimit && account.providerRate && account.verifiedAt && account.providerUsed!==null) {
    // The SES deployment uses a shared AWS principal. Only counts cross workspaces.
    const shared={emailJob:{emailAccount:{provider:'SES' as const}}};
    const used=await tx.deliveryAttempt.count({where:{...shared,OR:[{status:'CLAIMED'},{providerCalledAt:{gte:account.verifiedAt}}]}});
    if(used+account.providerUsed>=account.providerLimit+includeCurrent)return 'SES_DAILY_LIMIT';
    if(await tx.deliveryAttempt.count({where:{...shared,...since(1)}})>=account.providerRate+includeCurrent)return 'SES_RATE_LIMIT';
  }
  return null;
}
