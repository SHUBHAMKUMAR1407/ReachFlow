import { gmailProvider } from '@/lib/google/provider';
import { smtpSecret } from './sender-probes';
import { withUnsubscribe, personalize } from './personalization';
import 'server-only';
import juice from 'juice';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { getDatabase } from '@/lib/database/client';
import { decryptCredentials } from '@/lib/database/credentials';
import { claimEmailJob, beginEmailSend, completeEmailJob, failEmailJob, recoverExpiredLeases } from '@/lib/database/delivery';
import { issueUnsubscribeToken, createUnsubscribeUrl } from '@/lib/database/suppression';
import { type EmailProvider, type ProviderConfig } from '@/lib/email-providers';
import { SMTPProvider } from '@/lib/email-providers/smtp-provider';
import { SESProvider } from '@/lib/email-providers/ses-provider';
import { assertTrackingConfigured, appendTrackingPixel, wrapTrackingLinks } from '@/lib/tracking';
import { reconcileCampaigns } from './lifecycle';

export type ProviderFactory = (config: ProviderConfig) => EmailProvider;
function defaultProvider(config: ProviderConfig): EmailProvider {
  if (config.smtp) return new SMTPProvider({ ...config.smtp, timeoutMs: 30000 });
  if (config.ses) return new SESProvider(config.ses);
  throw new Error('Email provider unavailable');
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid encrypted account configuration');
  return value as Record<string, unknown>;
}
function smtpConfiguration(value: unknown) {
  const smtp = record(value);
  if (typeof smtp.host !== 'string' || typeof smtp.user !== 'string' || typeof smtp.pass !== 'string' ||
      typeof smtp.port !== 'number' || !Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535) throw new Error('Invalid SMTP configuration');
  return { host: smtp.host, user: smtp.user, pass: smtp.pass, port: smtp.port };
}
/** Internal worker entry. Public callers authenticate before reaching this service. */
export async function processDatabaseEmailJob(jobId: string, factory: ProviderFactory = defaultProvider, options: { useAI?: boolean } = {}) {
  assertTrackingConfigured();
  const claim = await claimEmailJob(jobId, { leaseMs: 180000 });
  if (!claim?.leaseToken) return { status: 'skipped' as const };
  let provider: EmailProvider | undefined;
  let admitted = false;
  try {
    const db = getDatabase();
    const job = await db.emailJob.findUniqueOrThrow({ where: { id: jobId }, include: {
      emailAccount: true, campaignRecipient: { include: { contact: true, campaign: true } },
    } });
    const account = job.emailAccount;
    if(!account.active||account.disconnectedAt) {
      await failEmailJob(jobId,claim.leaseToken,{errorCode:'SENDER_UNAVAILABLE',definitiveNonDelivery:true});
      return {status:'skipped' as const};
    }
    const secret = account.source==='ENV'||account.provider==='GMAIL'?{}:decryptCredentials<Record<string, unknown>>(account.encryptedCredentials, job.workspaceId, account.id);
    const providerConfig: ProviderConfig | undefined = account.provider === 'GMAIL' ? undefined : account.provider === 'SMTP' ? { smtp: account.source==='ENV'?smtpSecret(account):smtpConfiguration(secret.smtp) } : {
      ses: {
        region: typeof record(secret.ses).region === 'string' ? String(record(secret.ses).region) : process.env.AWS_SES_REGION || '',
        configurationSetName: typeof record(secret.ses).configurationSetName === 'string' ? String(record(secret.ses).configurationSetName) : undefined,
        accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    };
    const recipient = job.campaignRecipient;
    let subject = recipient.campaign.subject, html = recipient.campaign.htmlContent;
    if (job.stepKey !== 'initial') {
      const rule = await db.followUpRule.findUnique({ where: { workspaceId_campaignId_stepKey: {
        workspaceId: job.workspaceId, campaignId: recipient.campaignId, stepKey: job.stepKey,
      } }, include: { emailTemplate: true } });
      if (!rule?.active) throw new Error('Follow-up disabled');
      subject = rule.subject || rule.emailTemplate?.subject || subject;
      html = rule.htmlBody || rule.emailTemplate?.htmlBody || html;
      // AI work happens before SENDING; a slow generation can never authorize a stale claim.
      if (!recipient.campaign.managed && process.env.GEMINI_API_KEY && options.useAI !== false) {
        try {
          const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' });
          const generated = await model.generateContent(`Write a concise professional HTML follow-up, only HTML, using this approved template as context: ${html.slice(0, 12000)}. Do not invent offers or claims.`);
          html = generated.response.text().replace(/^```(?:html)?\s*|\s*```$/g, '');
        } catch { /* The configured template remains the fallback. */ }
      }
    }
    const fields = record(recipient.personalization);
    subject = personalize(subject, fields, false).replace(/[\r\n]+/g, ' ');
    html = juice(personalize(html, fields, true));
    if (recipient.campaign.trackingEnabled) html = appendTrackingPixel(wrapTrackingLinks(html, job.deliveryId), job.deliveryId);
    const rawToken = await issueUnsubscribeToken(job.workspaceId, recipient.contactId, undefined, job.id);
    const unsubscribe = createUnsubscribeUrl(rawToken);
    html = withUnsubscribe(html, unsubscribe);
    // Acquire OAuth access before final admission. The revision is checked again under the sender lock.
    provider = providerConfig ? factory(providerConfig) : await gmailProvider(account);
    const admission = await beginEmailSend(jobId, claim.leaseToken,account.revision);
    if (admission?.status !== 'SENDING') return { status: admission?.status === 'SUPPRESSED' ? 'suppressed' as const : 'skipped' as const };
    admitted = true;
    const result = await provider.send({
      from: account.fromEmail, replyTo:account.replyTo||undefined, fromName: account.fromName || 'ReachFlow', to: recipient.normalizedEmail, subject, html,
      headers: { 'X-Email-Id': job.deliveryId, 'Message-ID': `<${job.deliveryId}@${account.fromEmail.split('@')[1]}>` },
      tags: { emailId: job.deliveryId },
    });
    if (!result.success) {
      // Existing adapters cannot distinguish rejection from an ambiguous transport failure.
      await failEmailJob(jobId, claim.leaseToken, { errorCode: 'PROVIDER_OUTCOME_UNKNOWN' });
      return { status: 'uncertain' as const };
    }
    const completed = await completeEmailJob(jobId, claim.leaseToken, result.messageId, result.gmailThreadId);
    return { status: completed ? 'sent' as const : 'uncertain' as const };
  } catch {
    await failEmailJob(jobId, claim.leaseToken, { errorCode: admitted ? 'PROVIDER_OUTCOME_UNKNOWN' : 'PREPARATION_FAILED',
      definitiveNonDelivery: !admitted, retryable: !admitted });
    return { status: admitted ? 'uncertain' as const : 'retry' as const };
  } finally {
    try { await provider?.close?.(); } catch { console.warn('[Database worker] Provider cleanup failed'); }
  }
}

/** Authenticated cron calls this to recover claims and drain the durable outbox. */
export async function drainDatabaseJobs(limit = 20, workspaceId?: string, options: { useAI?: boolean } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid batch size');
  await recoverExpiredLeases({ limit: 100, workspaceId });
  const jobs = await getDatabase().emailJob.findMany({ where: { workspaceId, status: { in: ['PENDING', 'RETRY'] }, availableAt: { lte: new Date() }, campaignRecipient: { campaign: { archivedAt: null, status: { in: ['RUNNING','SCHEDULED'] }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] } } }, orderBy: { availableAt: 'asc' }, take: limit, select: { id: true } });
  const results = [];
  const deadline = Date.now() + 210000;
  for (const job of jobs) {
    if (Date.now() >= deadline) break;
    results.push(await processDatabaseEmailJob(job.id, undefined, options));
  }
  await reconcileCampaigns(workspaceId);
  return { processed: results.length, sent: results.filter(result => result.status === 'sent').length };
}
