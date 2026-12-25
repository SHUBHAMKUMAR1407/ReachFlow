import { getPersistenceMode } from '@/lib/database/config';
import { assertTrackingConfigured, appendTrackingPixel, wrapTrackingLinks, addTrackingViewLink } from '@/lib/tracking';
import { isSuppressed, normalizeSpreadsheetId } from '@/lib/input-validation';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import juice from 'juice';
import { enqueueCampaignJob } from '@/lib/sqs';
import { createCampaignJob, updateCampaignJobStatus, getRecipientsFromSheet } from '@/lib/sheets';
import { createEmailProvider } from '@/lib/email-providers';

type Recipient = Record<string, string>;

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

interface RequestBody {
  emailAccountId?:string;
  consent?:boolean;
  smtpConfig?: SmtpConfig;
  recipients: Recipient[];
  subject: string;
  htmlContent: string;
  spreadsheetId?: string;
  sheetName?: string;
  masterSpreadsheetId?: string;
  masterSheetName?: string;
}

class RequestValidationError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new RequestValidationError('Expected a string');
  return value;
}

function parseRequestBody(value: unknown): RequestBody {
  if (!isRecord(value) || typeof value.subject !== 'string' || typeof value.htmlContent !== 'string' || !Array.isArray(value.recipients)) {
    throw new RequestValidationError('Invalid campaign request');
  }
  const recipients = value.recipients.map((recipient: unknown): Recipient => {
    if (!isRecord(recipient)) throw new RequestValidationError('Invalid recipient');
    const parsed: Recipient = {};
    for (const [key, cell] of Object.entries(recipient)) {
      if (typeof cell !== 'string') throw new RequestValidationError('Recipient fields must be strings');
      parsed[key] = cell;
    }
    return parsed;
  });
  let smtpConfig: SmtpConfig | undefined;
  if (value.smtpConfig !== undefined) {
    const smtp = value.smtpConfig;
    if (!isRecord(smtp) || typeof smtp.host !== 'string' || typeof smtp.user !== 'string' || typeof smtp.pass !== 'string' ||
        typeof smtp.port !== 'number' || !Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535) {
      throw new RequestValidationError('Invalid SMTP configuration');
    }
    smtpConfig = { host: smtp.host, port: smtp.port, user: smtp.user, pass: smtp.pass };
  }
  return {
    consent:value.consent===true, emailAccountId:typeof value.emailAccountId==='string'?value.emailAccountId:undefined,
    subject: value.subject, htmlContent: value.htmlContent, recipients, smtpConfig,
    spreadsheetId: optionalString(value.spreadsheetId), sheetName: optionalString(value.sheetName),
    masterSpreadsheetId: optionalString(value.masterSpreadsheetId), masterSheetName: optionalString(value.masterSheetName),
  };
}

function personalizeHtml(html: string, recipient: Recipient): string {
  let result = html;
  for (const key of Object.keys(recipient)) {
    result = result.split(`{{${key}}}`).join(recipient[key] ?? '');
  }
  return result;
}

async function sendEmailsSynchronously(
  campaignId: string,
  recipients: Recipient[],
  subject: string,
  htmlContent: string,
  spreadsheetId: string | undefined,
  sheetName: string | undefined,
  smtpConfig: SmtpConfig | undefined,
  providerType: string
) {
  const provider = createEmailProvider({
    smtp: smtpConfig,
    ses: process.env.AWS_SES_REGION
      ? {
          region: process.env.AWS_SES_REGION,
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          configurationSetName: process.env.AWS_SES_CONFIGURATION_SET,
        }
      : undefined,
  });

  try {
    const results = { success: 0, failed: 0, errors: [] as string[] };
    const inlined = juice(htmlContent);

    for (const r of recipients) {
      const to = r.email?.trim();
      if (!to) {
        results.failed++;
        results.errors.push('Missing recipient.email');
        continue;
      }

      // Use recipient's campaign spreadsheet if available (from master sheet), otherwise use default
      const recipientSpreadsheetId = r._campaignSpreadsheetId || spreadsheetId;
      const recipientSheetName = r._campaignSheetName || sheetName || 'Sheet1';

      const emailId = randomUUID();
      const bodyPersonalized = personalizeHtml(inlined, r);

      // Add multiple tracking methods:
      // 1. Pixel tracking (works for non-Gmail clients)
      // 2. Link click tracking (works for Gmail - marks as seen when any link is clicked)
      // 3. "View in browser" link (works for Gmail - marks as seen when clicked)
      let bodyWithTracking = appendTrackingPixel(bodyPersonalized, emailId, recipientSpreadsheetId, recipientSheetName);
      bodyWithTracking = wrapTrackingLinks(bodyWithTracking, emailId, recipientSpreadsheetId, recipientSheetName);
      bodyWithTracking = addTrackingViewLink(bodyWithTracking, emailId, recipientSpreadsheetId, recipientSheetName);

      try {
        if (recipientSpreadsheetId) {
          const { setEmailIdByEmail } = await import('@/lib/sheets');
          await setEmailIdByEmail(recipientSpreadsheetId, to, emailId, recipientSheetName);
        }

        const res = await provider.send({
          from: providerType === 'ses' ? process.env.EMAIL_SENDER_ADDRESS || 'noreply@example.com' : smtpConfig!.user,
          fromName: process.env.EMAIL_SENDER_NAME || 'ReachFlow',
          to,
          subject,
          html: bodyWithTracking,
          headers: {
            'X-Email-Id': emailId,
            ...(recipientSpreadsheetId ? { 'X-Sheet-Id': recipientSpreadsheetId } : {}),
            ...(recipientSheetName ? { 'X-Sheet-Name': recipientSheetName } : {}),
          },
          tags: {
            emailId,
            ...(recipientSpreadsheetId ? { sheetId: recipientSpreadsheetId } : {}),
            ...(recipientSheetName ? { sheetName: recipientSheetName } : {}),
          },
        });

        if (res.success) {
          results.success++;
          // Update status, delivered, and deliveredAt immediately after successful send
          if (recipientSpreadsheetId) {
            try {
              const { batchUpdateByEmailId } = await import('@/lib/sheets');
              await batchUpdateByEmailId(recipientSpreadsheetId, emailId, {
                status: 'Sent',
                delivered: true,
                deliveredAt: new Date().toISOString()
              }, recipientSheetName);
            } catch {
              console.warn("[Send] Failed to update recipient fields for [redacted]:");
            }
          }
        } else {
          results.failed++;
          results.errors.push(`Failed to send to ${to}`);
          // Update status to "Failed" if send fails
          if (recipientSpreadsheetId) {
            try {
              const { batchUpdateByEmailId } = await import('@/lib/sheets');
              await batchUpdateByEmailId(recipientSpreadsheetId, emailId, {
                status: 'Failed'
              }, recipientSheetName);
            } catch {
              console.warn("[Send] Failed to update status for [redacted]:");
            }
          }
        }
      } catch {
        results.failed++;
        results.errors.push(`Failed to send to ${to}`);
      }

      // Update progress every 10 emails
      if (spreadsheetId && (results.success + results.failed) % 10 === 0) {
        try {
          await updateCampaignJobStatus(spreadsheetId, campaignId, {
            sentCount: results.success,
            failedCount: results.failed,
          });
        } catch {
          console.warn('[Send] Failed to update progress:');
        }
      }
    }


    // Final update
    if (spreadsheetId) {
      try {
        await updateCampaignJobStatus(spreadsheetId, campaignId, {
          sentCount: results.success,
          failedCount: results.failed,
          status: 'completed',
          completedAt: new Date().toISOString(),
        });
      } catch {
        console.warn('[Send] Failed to update final status:');
      }
    }

    return results;
  } finally {
    try { await provider.close?.(); } catch {
      console.warn('[Send] Email provider cleanup failed');
    }
  }
}

export async function POST(request: Request) {
  try {
    const body = parseRequestBody(await request.json());
    try { assertTrackingConfigured(); } catch {
      return NextResponse.json({ message: 'Configure the tracking signing secret and application origin before sending.' }, { status: 503 });
    }
    const { smtpConfig, subject, htmlContent, sheetName, masterSheetName } = body;
    const spreadsheetId = body.spreadsheetId ? normalizeSpreadsheetId(body.spreadsheetId) : undefined;
    const masterSpreadsheetId = body.masterSpreadsheetId ? normalizeSpreadsheetId(body.masterSpreadsheetId) : undefined;
    let recipients = body.recipients;

    if (!Array.isArray(recipients) || !recipients.length || !subject || !htmlContent) {
      return NextResponse.json({ message: 'Missing required fields for sending email.' }, { status: 400 });
    }

    const providerType = process.env.EMAIL_PROVIDER || 'smtp';
    if (providerType !== 'smtp' && providerType !== 'ses') {
      return NextResponse.json({ message: 'Configure EMAIL_PROVIDER as smtp or ses.' }, { status: 503 });
    }

    if (getPersistenceMode() === 'postgres') {
      const { handleDatabaseCampaign } = await import('@/lib/database/bridge');
      return handleDatabaseCampaign(request, body);
    }

    // Load server-side suppression state; client-provided flags cannot override it.
    const blockedBySheet = new Map<string, Set<string>>();
    for (const recipient of recipients) {
      const id = recipient._campaignSpreadsheetId || spreadsheetId;
      const tab = recipient._campaignSheetName || sheetName || 'Sheet1';
      if (!id) continue;
      const normalized = normalizeSpreadsheetId(id);
      if (recipient._campaignSpreadsheetId) recipient._campaignSpreadsheetId = normalized;
      const key = JSON.stringify([normalized, tab]);
      if (!blockedBySheet.has(key)) {
        const data = await getRecipientsFromSheet(normalized, tab);
        blockedBySheet.set(key, new Set(data.recipients.filter(isSuppressed).map(row => String(Object.entries(row).find(([key]) => ['email', 'e-mail', 'email address', 'emailaddress', 'mail'].includes(key.trim().toLowerCase()))?.[1] || '').trim().toLowerCase())));
      }
    }
    recipients = recipients.filter(recipient => {
      if (isSuppressed(recipient)) return false;
      const id = recipient._campaignSpreadsheetId || spreadsheetId;
      const tab = recipient._campaignSheetName || sheetName || 'Sheet1';
      return !id || !blockedBySheet.get(JSON.stringify([id, tab]))?.has(recipient.email?.trim().toLowerCase());
    });
    if (!recipients.length) return NextResponse.json({ message: 'No eligible recipients' }, { status: 400 });

    let finalSmtpConfig = smtpConfig;
    if (providerType === 'smtp' && (!finalSmtpConfig || !finalSmtpConfig.host || !finalSmtpConfig.pass)) {
        const envSmtpHost = process.env.SMTP_HOST;
        const envSmtpUser = process.env.SMTP_USER;
        const envSmtpPass = process.env.SMTP_PASS;
        if (envSmtpHost && envSmtpUser && envSmtpPass) {
            finalSmtpConfig = {
                host: envSmtpHost,
                port: parseInt(process.env.SMTP_PORT || '587', 10),
                user: envSmtpUser,
                pass: envSmtpPass,
            };
        }
    }

    if (providerType === 'smtp' && (!finalSmtpConfig?.host || !finalSmtpConfig.user || !finalSmtpConfig.pass)) {
      return NextResponse.json({ message: 'SMTP configuration required when EMAIL_PROVIDER is smtp' }, { status: 400 });
    }

    if (providerType === 'ses') {
      const required = ['AWS_SES_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'EMAIL_SENDER_ADDRESS'];
      const missing = required.filter((v) => !process.env[v]);
      if (missing.length) {
        return NextResponse.json({ message: `AWS SES environment variables not configured: ${missing.join(', ')}` }, { status: 400 });
      }
    }

    // Generate campaign ID
    const campaignId = randomUUID();

    // Create campaign job tracking in Google Sheets
    if (spreadsheetId) {
      try {
        await createCampaignJob(spreadsheetId, campaignId, subject, recipients.length);
      } catch {
        console.warn('[Send] Failed to create campaign job tracking:');
      }
    }

    // Check if SQS is configured
    // Note: For Vercel deployments, use SQS for large campaigns to avoid timeout
    // Vercel Hobby: 10s timeout, Pro: 60s timeout, Enterprise: 300s timeout
    const queueUrl = process.env.AWS_SQS_QUEUE_URL;

    if (queueUrl && providerType === 'smtp' && (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS)) {
      return NextResponse.json({ message: 'Async SMTP requires server SMTP configuration' }, { status: 400 });
    }
    if (queueUrl) {
      // Async mode: Enqueue job to SQS (recommended for production)
      const enqueueResult = await enqueueCampaignJob({
        campaignId,
        subject,
        htmlContent,
        recipients,
        trackingSheetId: spreadsheetId, // Keep for backward compatibility, but recipients have their own
        trackingSheetName: sheetName,
        emailProvider: providerType,
        fromAddress: providerType === 'ses'
          ? process.env.EMAIL_SENDER_ADDRESS || 'noreply@example.com'
          : process.env.SMTP_USER!,
        masterSpreadsheetId,
        masterSheetName,
      });

      if (!enqueueResult.success) {
        return NextResponse.json({
          message: 'Failed to enqueue campaign'
        }, { status: 500 });
      }

      return NextResponse.json({
        message: 'Campaign queued successfully',
        campaignId,
        recipientCount: recipients.length
      });
    } else {
      // Sync mode: Send emails immediately (fallback when SQS not configured)
      console.log('[Send] SQS not configured, sending emails synchronously');

      if (spreadsheetId) {
        try {
          await updateCampaignJobStatus(spreadsheetId, campaignId, { status: 'processing' });
        } catch {
          console.warn('[Send] Failed to update status to processing:');
        }
      }

      const results = await sendEmailsSynchronously(
        campaignId,
        recipients,
        subject,
        htmlContent,
        spreadsheetId,
        sheetName,
        finalSmtpConfig,
        providerType
      );

      return NextResponse.json({
        message: `Campaign completed. Sent: ${results.success}, Failed: ${results.failed}`,
        campaignId,
        recipientCount: recipients.length,
        results
      });
    }
  } catch (error: unknown) {
    if (error instanceof RequestValidationError || error instanceof SyntaxError) {
      return NextResponse.json({ message: 'Invalid campaign request.' }, { status: 400 });
    }
    console.error('Email Sending API Error:');
    return NextResponse.json({
      message: 'An unexpected server error occurred.',
      error: 'Email sending failed'
    }, { status: 500 });
  }
}
