import 'server-only';
import { testGoogleMailbox } from '@/lib/google/mail';
import { gmailHost, gmailPort, gmailSender, gmailCheck } from '@/lib/gmail';
import { Resolver } from 'node:dns/promises';
import { createPublicKey } from 'node:crypto';
import { SESv2Client, GetAccountCommand, GetEmailIdentityCommand } from '@aws-sdk/client-sesv2';
import nodemailer from 'nodemailer';
import type { EmailAccount, SendingDomain } from '@/generated/prisma/client';
import { getAuthMode } from '@/lib/auth/mode';
import { assertTenantEmailHost } from '@/lib/auth/email-policy';
import { decryptCredentials } from './credentials';
import { ManagementError } from '@/lib/management/validation';

export const proofLifetime = 7*86400000;
export const probeLifetime = 86400000;
export type RecordsCheck = {ownership:boolean;spf:boolean;dkim:boolean;dmarc:boolean};
export type Smtp = {host:string;port:number;user:string;pass:string};
export type Receipt = {code:string;capacity?:number;used?:number;rate?:number;selectors?:string[]};
export type Probes = {
  txt:(host:string)=>Promise<string[][]>;
  cname:(host:string)=>Promise<string[]>;
  smtp:(config:Smtp)=>Promise<boolean>;
  ses:(email:string,region:string)=>Promise<Receipt>;
};

export function domainName(input:unknown) {
  if(typeof input!=='string') throw new ManagementError('Enter a domain name.');
  const name=input.trim().toLowerCase().replace(/\.$/,'');
  if(name.length>240 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name))
    throw new ManagementError('Enter a full domain without a protocol, port or path.');
  return name;
}
export function addressName(value:unknown) {
  if(typeof value!=='string'||value.length>254||!/^([a-z0-9_+%'=-]+(?:\.[a-z0-9_+%'=-]+)*)@([^\s@]+)$/i.test(value)||value.split('@')[0].length>64)
    throw new ManagementError('Enter a valid sender or reply-to email address.');
  return value.split('@')[0].toLowerCase()+'@'+domainName(value.split('@')[1]);
}
export const senderDomain=(address:string)=>address.split('@')[1]?.toLowerCase()||'';

export function smtpSecret(account:EmailAccount):Smtp {
  if(account.source==='ENV'&&getAuthMode()!=='operator')throw new ManagementError('Environment SMTP is reserved for operator mode.');
  const raw=account.source==='ENV'?{
    host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),user:process.env.SMTP_USER,pass:process.env.SMTP_PASS,
  }:decryptCredentials<{smtp?:Smtp}>(account.encryptedCredentials,account.workspaceId,account.id).smtp;
  if(!raw?.host || !raw.user || !raw.pass || ![465,587].includes(raw.port)) throw new ManagementError('SMTP settings are missing. Reconnect the account.');
  if(account.source!=='ENV') {
    assertTenantEmailHost(raw.host,raw.port,'smtp');
    if(raw.user.trim().toLowerCase()!==account.fromEmail) throw new ManagementError('Use the authorised SMTP mailbox as the sender.');
  } else if(process.env.EMAIL_SENDER_ADDRESS?.toLowerCase()!==account.fromEmail && raw.user.toLowerCase()!==account.fromEmail) {
    throw new ManagementError('The platform sender has changed.');
  }
  if (gmailSender(account) && (raw.host !== gmailHost || raw.port !== gmailPort ||
      raw.user !== account.fromEmail || (account.replyTo && account.replyTo !== account.fromEmail))) {
    throw new ManagementError('Reconnect the matching Gmail mailbox with a Google app password.');
  }
  return {host:raw.host,port:raw.port,user:raw.user,pass:raw.pass};
}

export const providerProbes:Probes={
  txt:host=>new Resolver({timeout:3500,tries:2}).resolveTxt(host),
  cname:host=>new Resolver({timeout:3500,tries:2}).resolveCname(host),
  async smtp(config) {
    const client=nodemailer.createTransport({
      host:config.host,port:config.port,secure:config.port===465,requireTLS:true,
      auth:{user:config.user,pass:config.pass},tls:{minVersion:'TLSv1.2',rejectUnauthorized:true,servername:config.host},
      connectionTimeout:8000,greetingTimeout:8000,socketTimeout:10000,
      logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true,
    });
    try {return await client.verify();} finally {client.close();}
  },
  async ses(email,region) {
    const client=new SESv2Client({region,maxAttempts:1,ignoreConfiguredEndpointUrls:true});
    try {
      const options={abortSignal:AbortSignal.timeout(12000)};
      const [info,identity]=await Promise.all([
        client.send(new GetAccountCommand({}),options),
        client.send(new GetEmailIdentityCommand({EmailIdentity:senderDomain(email)}),options),
      ]);
      const quota=info.SendQuota;
      if(!info.SendingEnabled || !info.ProductionAccessEnabled || info.EnforcementStatus!=='HEALTHY')
        return {code:'SES_RESTRICTED'};
      if(!identity.VerifiedForSendingStatus || identity.DkimAttributes?.Status!=='SUCCESS' ||
        !identity.DkimAttributes.SigningEnabled || !identity.DkimAttributes.Tokens?.length) return {code:'SES_IDENTITY'};
      if(!quota?.Max24HourSend || !quota.MaxSendRate || quota.SentLast24Hours===undefined || quota.Max24HourSend<1 || quota.MaxSendRate<1)
        return {code:'SES_QUOTA'};
      return {code:'OK',capacity:Math.min(2147483647,Math.floor(quota.Max24HourSend)),
        used:Math.min(2147483647,Math.ceil(quota.SentLast24Hours)),rate:Math.floor(quota.MaxSendRate),
        selectors:identity.DkimAttributes.Tokens.filter(v=>/^[a-z0-9]{1,63}$/i.test(v))};
    } finally {client.destroy();}
  },
};
function hasKey(value:string) {
  const p=value.match(/(?:^|;)\s*p\s*=\s*([^;]+)/i)?.[1].replace(/\s/g,'');
  if (!p || !/^[a-z0-9+/]+=*$/i.test(p))return false;
  if (/\bk=ed25519\b/i.test(value))return Buffer.from(p,'base64').length===32;
  try{
    const key=createPublicKey({key:Buffer.from(p,'base64'),type:'spki',format:'der'});
    return key.asymmetricKeyType==='rsa' && (key.asymmetricKeyDetails?.modulusLength||0)>=1024;
  } catch{return false;}
}

export async function inspectDns(domain:SendingDomain,probes:Probes) {
  const {name,selector,challenge}=domain;
  const query=async(host:string)=>{
    try {return (await probes.txt(host)).map(row=>row.join('').trim());}catch{return [];}
  };
  const [proof,root,keys,policies]=await Promise.all([
    query('_reachflow.'+name),query(name),query(selector+'._domainkey.'+name),query('_dmarc.'+name),
  ]);
  const spf=root.filter(v=>/^v=spf1(?:\s|$)/i.test(v));
  const dmarc=policies.filter(v=>/^v=DMARC1\s*;/i.test(v));
  return {
    ownership:proof.includes('reachflow-verify='+challenge),
    spf:spf.length===1 && !/(?:^|\s)\+?all(?:\s|$)/i.test(spf[0]) && /\s[~-]all$/i.test(spf[0]),
    dkim:keys.length===1 && hasKey(keys[0]),
    dmarc:dmarc.length===1 && /^v=DMARC1\s*;\s*p=(none|quarantine|reject)\s*(;|$)/i.test(dmarc[0]),
  };
}

export async function senderProbe(account:EmailAccount,probes:Probes):Promise<Receipt>{
  try {
    if(account.provider==='GMAIL') return testGoogleMailbox(account);
    if(account.provider==='SMTP') {
      const config=smtpSecret(account);
      if (!await probes.smtp(config)) return { code: 'SMTP_AUTH' };
      // A generic SMTP probe or a domain check cannot establish personal Gmail ownership.
      return { code: gmailSender(account) ? gmailCheck : 'OK' };
    }
    const result=await probes.ses(account.fromEmail,process.env.AWS_SES_REGION!);
    if(result.code!=='OK') return result;
    const selectors=result.selectors||[];
    if(!selectors.length || !selectors.every(token=>/^[a-z0-9]{1,63}$/i.test(token)))return {code:'SES_IDENTITY'};
    const records=await Promise.all(selectors.map(token=>probes.cname(token+'._domainkey.'+senderDomain(account.fromEmail))));
    if(records.some((row,i)=>!row.some(record=>record.toLowerCase().replace(/\.$/,'')===selectors[i]+'.dkim.amazonses.com')))return {...result,code:'SES_DKIM'};
    return result;
  } catch (error) {
    const e=error as {code?:string;name?:string};
    if(account.provider==='SES')return {code:e?.name==='NotFoundException'?'SES_IDENTITY':'SES_ACCESS'};
    if(e?.code==='EAUTH')return {code:'SMTP_AUTH'};
    if(e?.code==='ETLS')return {code:'TLS'};
    if(error instanceof ManagementError)return {code:'CONFIG'};
    return {code:'SMTP_CONNECTION'};
  }
}
