import 'server-only';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { EmailAccount } from '@/generated/prisma/client';
import type { EmailProvider, EmailMessage } from '@/lib/email-providers/types';
import { accessToken, flagReconnect, gmailRequest, ReconnectGmail } from './mail';

export async function encodeGmailMessage(account: EmailAccount, message: EmailMessage) {
  if (message.from !== account.fromEmail || /[\r\n,;<>]/.test(message.to)) throw new Error('Invalid Gmail envelope');
  const mime = new MailComposer({
    from:{name:message.fromName || '',address:account.fromEmail},replyTo:account.fromEmail,
    to:{name:'',address:message.to},subject:message.subject,html:message.html,text:message.text,
    messageId:message.headers?.['Message-ID'],
    headers:message.headers?.['X-Email-Id'] ? {'X-Email-Id':message.headers['X-Email-Id']} : {},
    disableFileAccess:true,disableUrlAccess:true,
  });
  return (await mime.compile().build()).toString('base64url');
}

export async function gmailProvider(account: EmailAccount): Promise<EmailProvider> {
  async function authorized<T>(fn:()=>Promise<T>) {
    try { return await fn(); }
    catch (error) {
      if (error instanceof ReconnectGmail) await flagReconnect(account);
      throw error;
    }
  }
  const token = await authorized(()=>accessToken(account));
  return {
    async send(message) {
      const raw = await encodeGmailMessage(account,message);
      const result = await authorized(()=>gmailRequest(token,'messages/send',{raw}));
      if (typeof result.id !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(result.id) ||
          typeof result.threadId !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(result.threadId)) throw new Error('Missing Gmail receipt');
      return {success:true,messageId:result.id,gmailThreadId:result.threadId};
    },
  };
}
