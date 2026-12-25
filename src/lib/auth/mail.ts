import 'server-only';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { SMTPProvider } from '@/lib/email-providers/smtp-provider';

export interface AuthMail { to: string; subject: string; url: string }
export type AuthMailTransport = (message: AuthMail) => Promise<void>;

/** Dedicated transactional mail, with no marketing tracking or campaign queue. */
export const sendAuthMail: AuthMailTransport = async message => {
  if (process.env.AUTH_EMAIL_TRANSPORT === 'capture') {
    if (process.env.NODE_ENV !== 'development') throw new Error('Capture transport is development only');
    const directory = resolve(process.cwd(), '../.tmp/auth-mail');
    await mkdir(directory, { recursive: true });
    const identity = createHash('sha256').update(message.to).digest('hex');
    await writeFile(resolve(directory, `${identity}-${randomUUID()}.json`), JSON.stringify(message), { mode: 0o600 });
    return;
  }
  if (process.env.AUTH_EMAIL_TRANSPORT !== 'smtp') throw new Error('Authentication mail is not configured');
  const { AUTH_SMTP_HOST: host, AUTH_SMTP_USER: user, AUTH_SMTP_PASS: pass, AUTH_EMAIL_FROM: from } = process.env;
  const port = Number(process.env.AUTH_SMTP_PORT || 587);
  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Authentication mail is not configured');
  const provider = new SMTPProvider({ host, user, pass, port, timeoutMs: 15000 });
  const url = message.url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  try {
    const result = await provider.send({ from, fromName: 'ReachFlow', to: message.to, subject: message.subject,
      html: `<p>Continue securely with ReachFlow:</p><p><a href="${url}">Continue</a></p><p>If you did not request this, you can ignore this email.</p>` });
    if (!result.success) throw new Error('Authentication email could not be delivered');
  } finally { await provider.close?.(); }
};
