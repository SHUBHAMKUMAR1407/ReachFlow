import { SESProvider } from '../src/lib/email-providers/ses-provider';
import { SMTPProvider } from '../src/lib/email-providers/smtp-provider';
import type { EmailProvider } from '../src/lib/email-providers/types';

export function createProvider(provider: 'ses' | 'smtp', env = process.env): EmailProvider {
  if (provider === 'ses')
    return new SESProvider({
      region: env.AWS_SES_REGION || 'us-east-1',
      configurationSetName: env.AWS_SES_CONFIGURATION_SET,
    });
  const { SMTP_HOST: host, SMTP_PORT, SMTP_USER: user, SMTP_PASS: pass } = env;
  const port = Number(SMTP_PORT);
  if (provider !== 'smtp' || !host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid worker mail configuration');
  }
  return new SMTPProvider({ host, port, user, pass, timeoutMs: 30000, requireTLS: port !== 465 });
}
