import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { requireUserSession } from '@/lib/auth/context';
import { getAuthMode } from '@/lib/auth/mode';
import { requireWorkspaceMembership, requirePermission, isUuid, type WorkspaceContext } from '@/lib/database/authorization';
import { getDatabase } from '@/lib/database/client';
import { assertCredentialsConfigured, encryptCredentials } from '@/lib/database/credentials';
import { senderLock } from '@/lib/database/sender';
import { gmailTokenCheck, personalGmail } from '@/lib/gmail';
import { audit } from '@/lib/management/campaigns';
import { consentUrl, readGrant, type GmailGrant } from './mail';

export const lifetime = 600;
export const cookieName = 'gmail-pkce';
type Choice = { replies: boolean; id?: string; revision?: number };

export async function gmailSession(headers: Headers) {
  if (getAuthMode() !== 'users') throw new Error('User login required');
  const {session, user} = await requireUserSession(headers);
  const ctx = await requireWorkspaceMembership(user.id, session.activeWorkspaceId || '', 'account:manage');
  return {ctx, sessionId:session.id};
}

type Session = {ctx:WorkspaceContext; sessionId:string};
function identifier({ctx,sessionId}:Session, state:string, verifier:string) {
  const binding = [ctx.workspaceId,ctx.memberId,ctx.userId,sessionId,state,verifier];
  return 'gmail:' + createHash('sha256').update(JSON.stringify(binding)).digest('hex');
}

export async function beginConsent(session:Session, input:Choice) {
  assertCredentialsConfigured();
  const {ctx} = session;
  await requirePermission(ctx,'account:manage');
  const db = getDatabase();
  if (typeof input.replies !== 'boolean') throw new Error('Choose permissions');
  const choice:Choice = {replies:input.replies};
  if (input.id !== undefined) {
    if (typeof input.id !== 'string' || !isUuid(input.id) || !Number.isSafeInteger(input.revision)) throw new Error('Invalid sender');
    const sender = await db.emailAccount.findFirst({where:{workspaceId:ctx.workspaceId,id:input.id,provider:'GMAIL',disconnectedAt:null}});
    if (!sender || sender.revision !== input.revision) throw new Error('Refresh sender');
    choice.id = sender.id;
    choice.revision = sender.revision;
  }
  const state = randomUUID();
  const {url,verifier} = await consentUrl(state, choice.replies);
  await db.verification.deleteMany({where:{identifier:{startsWith:'gmail:'},expiresAt:{lte:new Date()}}});
  await db.verification.create({data:{
    identifier:identifier(session,state,verifier),value:JSON.stringify(choice),expiresAt:new Date(Date.now()+lifetime*1000),
    id:state,
  }});
  return {url,verifier};
}

export async function consumeConsent(session:Session, state:string, verifier:string):Promise<Choice> {
  if (!isUuid(state) || !verifier) throw new Error('Invalid authorization');
  const row = await getDatabase().verification.delete({where:{
    id:state,identifier:identifier(session,state,verifier),expiresAt:{gt:new Date()},
  }});
  return JSON.parse(row.value);
}

export async function saveMailbox(ctx:WorkspaceContext, choice:Choice, grant:GmailGrant) {
  if (!personalGmail(grant.email)) return 'personal';
  if (grant.replies !== choice.replies || !grant.subject || !grant.refreshToken) throw new Error('Invalid grant');
  const {workspaceId} = ctx;
  return getDatabase().$transaction(async tx=>{
    await requirePermission(ctx,'account:manage',tx);
    await senderLock(tx,workspaceId);
    const existing = await tx.emailAccount.findFirst({where:{
      workspaceId,provider:'GMAIL',fromEmail:grant.email,disconnectedAt:null,
    }});
    if (choice.id) {
      if (!existing || existing.id!==choice.id || existing.revision!==choice.revision) return 'mismatch';
      if (readGrant(existing).subject !== grant.subject) return 'mismatch';
    } else if (existing) return 'duplicate';
    const now = new Date();
    const id = existing?.id ?? randomUUID();
    const data = {encryptedCredentials:encryptCredentials({gmail:grant},workspaceId,id),
      checkedAt:now,verifiedAt:now,checkCode:gmailTokenCheck};
    if (existing) {
      await tx.emailAccount.update({where:{id},data:{...data,revision:{increment:1}}});
    } else {
      await tx.emailAccount.create({data:{...data,id,workspaceId,provider:'GMAIL',source:'OAUTH',
        name:'Personal Gmail',fromEmail:grant.email,replyTo:grant.email,active:true}});
    }
    await audit(tx,ctx,existing?'sender.google.reconnect':'sender.google.connect','EmailAccount',id);
    return 'connected';
  });
}
