import 'server-only';
import addressparser from 'nodemailer/lib/addressparser';
import { getDatabase } from '@/lib/database/client';
import { recordProviderEvent } from '@/lib/database/events';
import { gmailTokenCheck } from '@/lib/gmail';
import { accessToken, flagReconnect, gmailRequest, readGrant, ReconnectGmail } from './mail';

type Metadata = {
  id: string;
  labelIds?: string[];
  payload?: {headers?: {name:string; value:string}[]};
};
type Thread = {id:string; messages?: Metadata[]};

function header(message:Metadata, key:string) {
  return message.payload?.headers?.find(h=>h.name.toLowerCase()===key)?.value.trim() || '';
}

export function matchingReply(thread:Thread, threadId:string, sentId:string, recipient:string) {
  if (thread.id !== threadId || !Array.isArray(thread.messages)) return;
  const index = thread.messages.findIndex(m=>m.id===sentId && m.labelIds?.includes('SENT'));
  if (index < 0) return;
  const original = header(thread.messages[index],'message-id');
  if (!original) return;
  for (const message of thread.messages.slice(index+1)) {
    if (!/^[a-z0-9_-]{1,128}$/i.test(message.id) || message.id===sentId ||
        message.labelIds?.some(label=>['SENT','DRAFT','SPAM','TRASH'].includes(label))) continue;
    const automatic = header(message,'auto-submitted').toLowerCase();
    if (automatic && automatic!=='no') continue;
    const addresses = addressparser(header(message,'from'),{flatten:true});
    if (addresses.length !== 1 || addresses[0].address?.toLowerCase()!==recipient) continue;
    const refs = header(message,'in-reply-to')+' '+header(message,'references');
    if (!refs.split(/\s+/).includes(original)) continue;
    return message.id;
  }
}

const fields = 'format=metadata&fields=id,messages(id,labelIds,payload(headers))' +
  ['From','Message-ID','References','In-Reply-To','Auto-Submitted'].map(key=>'&metadataHeaders='+key).join('');

export async function syncGmailReplies(workspaceId:string) {
  const db = getDatabase();
  const now = Date.now();
  const jobs = await db.emailJob.findMany({
    where:{workspaceId,status:'SENT',gmailThreadId:{not:null},providerMessageId:{not:null},
      sentAt:{gte:new Date(now-30*86400000)},OR:[{gmailCheckedAt:null},{gmailCheckedAt:{lt:new Date(now-60000)}}],
      emailAccount:{provider:'GMAIL',active:true,disconnectedAt:null,checkCode:gmailTokenCheck},
      campaignRecipient:{repliedAt:null}},
    select:{id:true,emailAccount:true,gmailCheckedAt:true,gmailThreadId:true,providerMessageId:true,deliveryId:true,
      campaignRecipient:{select:{normalizedEmail:true}}},
    orderBy:[{gmailCheckedAt:{sort:'asc',nulls:'first'}},{sentAt:'desc'}],take:20,
  });
  const tokens = new Map<string,Promise<string>>();
  let matched = 0;
  for (const job of jobs) {
    if (Date.now()-now > 15000) break;
    const account = job.emailAccount;
    try {
      if (!job.gmailThreadId || !job.providerMessageId || !readGrant(account).replies) continue;
      if (!tokens.has(account.id)) tokens.set(account.id,accessToken(account));
      const token = await tokens.get(account.id)!;
      const thread = await gmailRequest(token,'threads/'+encodeURIComponent(job.gmailThreadId)+'?'+fields);
      const reply = matchingReply(thread,job.gmailThreadId,job.providerMessageId,job.campaignRecipient.normalizedEmail);
      if (reply) {
        const live = await db.emailAccount.findFirst({where:{workspaceId,id:account.id,revision:account.revision,active:true,disconnectedAt:null}});
        if (!live) continue;
        await recordProviderEvent(job.deliveryId,{type:'REPLIED',provider:'gmail',providerEventId:account.id+':'+reply});
        matched++;
      }
    } catch (error) {
      if (error instanceof ReconnectGmail) await flagReconnect(account);
      else console.warn('[Gmail] Reply check unavailable');
    } finally {
      await db.emailJob.updateMany({where:{id:job.id,workspaceId,gmailCheckedAt:job.gmailCheckedAt},data:{gmailCheckedAt:new Date()}});
    }
  }
  return matched;
}
