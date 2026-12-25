import { personalGmail } from '@/lib/gmail';
import 'server-only';
import { auth, oauth2 } from 'googleapis/build/src/apis/oauth2';
import type { EmailAccount } from '@/generated/prisma/client';
import { decryptCredentials } from '@/lib/database/credentials';
import { gmailTokenCheck } from '@/lib/gmail';
import { googleClient } from './config';

const sendScope = 'https://www.googleapis.com/auth/gmail.send';
const metadataScope = 'https://www.googleapis.com/auth/gmail.metadata';
const emailScope = 'https://www.googleapis.com/auth/userinfo.email';
const root = 'https://gmail.googleapis.com/gmail/v1/users/me/';

export type GmailGrant = {
  email: string;
  subject: string;
  refreshToken: string;
  replies: boolean;
};

export class ReconnectGmail extends Error {
  constructor() { super('Reconnect Gmail to renew access.'); }
}

function client() {
  const { clientId, clientSecret, redirectUri } = googleClient();
  return new auth.OAuth2(clientId, clientSecret, redirectUri);
}

export async function consentUrl(state: string, replies: boolean) {
  const google = client();
  const { codeVerifier, codeChallenge } = await google.generateCodeVerifierAsync();
  if (!codeChallenge) throw new Error("PKCE unavailable");
  const url = new URL(google.generateAuthUrl({
    state, response_type: 'code', access_type: 'offline', prompt: 'consent select_account',
    include_granted_scopes: false,
    scope: ['openid', emailScope, sendScope, ...(replies ? [metadataScope] : [])],
  }));
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return { url: url.href, verifier: codeVerifier };
}

export async function exchangeGmailCode(code: string, verifier: string, replies: boolean): Promise<GmailGrant> {
  const google = client();
  const { tokens } = await google.getToken({ code, codeVerifier: verifier });
  const granted = new Set(tokens.scope?.split(' '));
  if (!tokens.access_token || !tokens.refresh_token || !granted.has(sendScope) ||
      (replies && !granted.has(metadataScope))) throw new ReconnectGmail();
  google.setCredentials(tokens);
  const { data } = await oauth2({ version: 'v2', auth: google }).userinfo.get({}, { timeout: 10000 });
  if (!data.verified_email || !data.email || !data.id) throw new ReconnectGmail();
  return { email: data.email.trim().toLowerCase(), subject: data.id, refreshToken: tokens.refresh_token, replies };
}

export function readGrant(account: Pick<EmailAccount, 'id'|'workspaceId'|'encryptedCredentials'|'fromEmail'|'replyTo'|'source'|'provider'>): GmailGrant {
  const { gmail } = decryptCredentials<{ gmail?: GmailGrant }>(account.encryptedCredentials, account.workspaceId, account.id);
  if (!personalGmail(account.fromEmail) || account.provider !== 'GMAIL' || account.source !== 'OAUTH' || !gmail?.subject || !gmail.refreshToken ||
      gmail.email !== account.fromEmail || (account.replyTo && account.replyTo !== gmail.email) ||
      typeof gmail.replies !== 'boolean') throw new ReconnectGmail();
  return gmail;
}

export async function accessToken(account: EmailAccount) {
  const grant = readGrant(account);
  const google = client();
  google.setCredentials({ refresh_token: grant.refreshToken });
  try {
    const { credentials } = await google.refreshAccessToken();
    const scopes = credentials.scope?.split(' ');
    if (!credentials.access_token || (scopes && (!scopes.includes(sendScope) ||
        (grant.replies && !scopes.includes(metadataScope))))) throw new ReconnectGmail();
    return credentials.access_token;
  } catch (error) {
    const response = (error as {response?:{data?:{error?:string}}})?.response;
    if (error instanceof ReconnectGmail || response?.data?.error === 'invalid_grant') throw new ReconnectGmail();
    throw new Error('Gmail authentication is temporarily unavailable');
  }
}

export async function testGoogleMailbox(account: EmailAccount) {
  try {
    const grant = readGrant(account);
    const google = client();
    google.setCredentials({ access_token: await accessToken(account) });
    const { data } = await oauth2({ version: 'v2', auth: google }).userinfo.get({}, { timeout: 10000 });
    if (data.id !== grant.subject || !data.verified_email || data.email?.toLowerCase() !== account.fromEmail)
      return { code: 'GOOGLE_REAUTH' };
    return { code: gmailTokenCheck };
  } catch (error) {
    return { code: error instanceof ReconnectGmail ? 'GOOGLE_REAUTH' : 'GOOGLE_ERROR' };
  }
}

export async function gmailRequest(token: string, path: string, body?: {raw:string; threadId?:string}) {
  const response = await fetch(root + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization:'Bearer ' + token, ...(body ? {'Content-Type':'application/json'} : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect:'error', cache:'no-store', signal:AbortSignal.timeout(12000),
  });
  if (response.status === 401) throw new ReconnectGmail();
  if (response.status === 403) {
    const reason = await response.json().catch(()=>null);
    if (reason?.error?.errors?.some((issue:{reason:string})=>issue.reason==='insufficientPermissions'))
      throw new ReconnectGmail();
  }
  if (!response.ok) throw new Error('Gmail API request failed');
  return response.json();
}

export async function flagReconnect(account: EmailAccount) {
  const { getDatabase } = await import('@/lib/database/client');
  await getDatabase().emailAccount.updateMany({
    where: {id:account.id,workspaceId:account.workspaceId,revision:account.revision,disconnectedAt:null},
    data: { checkCode:'GOOGLE_REAUTH', verifiedAt:null, preferred:null, revision:{increment:1} },
  });
}
