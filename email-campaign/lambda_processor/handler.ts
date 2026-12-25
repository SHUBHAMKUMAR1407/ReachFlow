import { randomUUID } from 'node:crypto';
import { createProvider } from '../mail';
import type { EmailMessage } from '../../src/lib/email-providers/types';
import { isSuppressed, normalizeSpreadsheetId } from '../../src/lib/input-validation';
import type { CampaignJob } from '../../src/lib/sqs';
import {
  batchUpdateByEmailId,
  escapeSheetName,
  getSheetsClient,
  getSpreadsheetTitles,
  setEmailIdByEmail,
  updateCampaignJobStatus,
  updateMasterSpreadsheetStatus,
} from '../../src/lib/sheets';
import {
  assertTrackingConfigured,
  appendTrackingPixel,
  wrapTrackingLinks,
  addTrackingViewLink,
} from '../../src/lib/tracking';

interface Sheet {
  id: string;
  name: string;
}

type Recipient = CampaignJob['recipients'][number];
type Delivery = { status: string; delivered?: boolean; deliveredAt?: string };

export function personalize(template: string, recipient: Recipient) {
  const fields = new Map(Object.entries(recipient).map(([key, value]) => [key.toLowerCase(), value]));
  return template.replace(/{{([^{}]+)}}/g, (placeholder, key: string) => {
    const field = key.toLowerCase();
    return fields.has(field) ? fields.get(field) || '' : placeholder;
  });
}

function blocked(fields: Record<string, unknown>) {
  return (
    isSuppressed(fields) ||
    Object.entries(fields).some(
      ([key, value]) =>
        ['bounced', 'complaint', 'suppressed', 'unsubscribed', 'status'].includes(key.toLowerCase().trim()) &&
        /^(true|yes|y|1|suppressed|unsubscribed|bounced|complaint)$/i.test(String(value).trim()),
    )
  );
}

export async function suppressed(recipient: Recipient, sheet: Sheet, read = readRows) {
  if (blocked(recipient)) return true;
  if (!sheet.id) throw new Error('Tracking spreadsheet required');
  const rows = await read(sheet, 'A:R');
  const email = recipient.email.trim().toLowerCase();
  const row = rows.slice(1).find((row) => String(row[0]).trim().toLowerCase() === email);
  return !row || blocked({ bounced: row[11], complaint: row[13], suppressed: row[14], status: row[17] });
}

async function readRows(sheet: Sheet, cells: string): Promise<string[][]> {
  const response = await getSheetsClient().spreadsheets.values.get({
    spreadsheetId: normalizeSpreadsheetId(sheet.id),
    range: escapeSheetName(sheet.name) + '!' + cells,
  });
  return response.data.values ?? [];
}

async function updateMaster(job: CampaignJob, ids: Set<string>, failed: number) {
  if (!job.masterSpreadsheetId) return;
  const id = job.masterSpreadsheetId;
  const titles = await getSpreadsheetTitles(id);
  const name = titles.find((title) => title === (job.masterSheetName || 'Sheet1')) || titles[0];
  if (!name) return;
  const [header, ...rows] = await readRows({ id, name }, 'A:ZZ');
  const column = header?.findIndex((key) => /^spreadsheet ?id$/i.test(key.trim())) ?? -1;
  if (column < 0) return;
  for (const sheetId of ids) {
    const row = rows.findIndex((row) => row[column]?.trim() === sheetId.trim());
    if (row >= 0)
      await updateMasterSpreadsheetStatus(id, name, row + 2, {
        lastProcessed: new Date().toISOString(),
        error: failed ? failed + ' emails failed' : '',
      });
  }
}

const services = {
  suppressed,
  createProvider,
  updateMaster,
  status: updateCampaignJobStatus,
  setId: setEmailIdByEmail,
  update: (sheet: Sheet, emailId: string, changes: Delivery) =>
    batchUpdateByEmailId(sheet.id, emailId, changes, sheet.name),
};

async function recordProgress(write: () => Promise<unknown>) {
  try {
    await write();
  } catch {
    console.warn('Unable to record campaign progress');
  }
}

export async function processCampaign(job: CampaignJob, io = services) {
  assertTrackingConfigured();
  const provider = job.emailProvider ?? process.env.EMAIL_PROVIDER ?? 'ses';
  if (
    (provider !== 'smtp' && provider !== 'ses') ||
    !Array.isArray(job.recipients) ||
    !job.campaignId ||
    !job.fromAddress ||
    typeof job.subject !== 'string' ||
    typeof job.htmlContent !== 'string'
  ) {
    throw new Error('Invalid campaign');
  }
  const recipients = job.recipients.map((recipient) => ({
    recipient,
    email: recipient.email?.trim(),
    sheet: {
      id: recipient._campaignSpreadsheetId || job.trackingSheetId || '',
      name: recipient._campaignSheetName || job.trackingSheetName || 'Sheet1',
    },
  }));
  // Finish all lookups before the first provider call so SQS can safely retry a failed preflight.
  const excluded: boolean[] = [];
  for (const { recipient, email, sheet } of recipients) {
    if (email && sheet.id) sheet.id = normalizeSpreadsheetId(sheet.id);
    excluded.push(Boolean(email) && (await io.suppressed(recipient, sheet)));
  }
  const first = recipients[0]?.sheet.id;
  const counts = { sent: 0, failed: 0, suppressed: 0, errors: [] as string[] };
  const progress = (completed: boolean) =>
    first &&
    io.status(first, job.campaignId, {
      sentCount: counts.sent,
      failedCount: counts.failed,
      ...(completed ? { status: 'completed', completedAt: new Date().toISOString() } : {}),
    });
  if (first) await io.status(first, job.campaignId, { status: 'processing' });
  const transport = io.createProvider(provider);
  try {
    for (const [index, { recipient, email, sheet }] of recipients.entries()) {
      if (!email) {
        counts.failed++;
        counts.errors.push('Missing email address');
        continue;
      }
      try {
        if (excluded[index] || (await io.suppressed(recipient, sheet))) {
          counts.suppressed++;
          continue;
        }
      } catch {
        counts.failed++;
        counts.errors.push('Suppression recheck failed; recipient not sent');
        continue;
      }

      const id = randomUUID();
      let html = personalize(job.htmlContent, recipient);
      html = appendTrackingPixel(html, id, sheet.id, sheet.name);
      html = wrapTrackingLinks(html, id, sheet.id, sheet.name);
      html = addTrackingViewLink(html, id, sheet.id, sheet.name);
      await recordProgress(() => io.setId(sheet.id, email, id, sheet.name));
      const message: EmailMessage = {
        from: job.fromAddress,
        to: email,
        subject: job.subject,
        html,
        text: 'Please view the HTML version of this message.',
        ...(provider === 'ses'
          ? { tags: { emailId: id, sheetId: sheet.id, sheetName: sheet.name } }
          : { headers: { 'Message-ID': '<' + id + '@' + process.env.SMTP_USER?.split('@').pop() + '>' } }),
      };
      const result = await transport.send(message).catch(() => ({ success: false }));
      const updates: Delivery = { status: result.success ? 'Sent' : 'Failed' };
      if (result.success) {
        counts.sent++;
        // Only SES notifications may set delivery fields for SES recipients.
        if (provider === 'smtp') {
          updates.delivered = true;
          updates.deliveredAt = new Date().toISOString();
        }
      } else {
        counts.failed++;
        counts.errors.push('Email send failed');
      }
      await recordProgress(() => io.update(sheet, id, updates));
      if ((counts.sent + counts.failed) % 10 === 0) await progress(false);
    }
  } finally {
    await transport.close?.();
  }
  await progress(true);
  const ids = new Set(recipients.map((r) => r.sheet.id).filter(Boolean));
  if (job.trackingSheetId) ids.add(job.trackingSheetId);
  await recordProgress(() => io.updateMaster(job, ids, counts.failed));
  return counts;
}

export async function dispatchDurable(message: Record<string, unknown>) {
  const { jobId, version } = message;
  if (
    version !== 2 ||
    Object.keys(message).length !== 2 ||
    typeof jobId !== 'string' ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(jobId)
  )
    throw new Error('Invalid durable job');
  const { REACHFLOW_APP_URL: origin = '', WORKER_SECRET_TOKEN: token = '' } = process.env;
  if (!/^https:\/\/[^@/?#\s\\]+\/?$/i.test(origin) || !/^[!-~]+$/.test(token)) {
    throw new Error('Invalid durable worker configuration');
  }
  let url: URL;
  try {
    url = new URL('/api/internal/email-jobs/process', origin);
  } catch {
    throw new Error('Invalid durable worker configuration');
  }
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ version, jobId }),
  });
  await response.body?.cancel().catch(() => {});
  if (response.status !== 200) throw new Error('Durable job processing failed');
}

export async function lambda_handler(event: { Records?: { body: string }[] }) {
  const mode = process.env.PERSISTENCE_MODE ?? 'sheets';
  for (const record of event.Records ?? []) {
    let legacy: CampaignJob | undefined;
    try {
      const message = JSON.parse(record.body);
      if (
        !['sheets', 'postgres'].includes(mode) ||
        !message ||
        typeof message !== 'object' ||
        Array.isArray(message)
      ) {
        throw new Error('Invalid campaign message');
      }
      if (message.version === 2) {
        await dispatchDurable(message);
      } else if (mode === 'sheets' && (message.version === 1 || !Object.hasOwn(message, 'version'))) {
        legacy = message;
        await processCampaign(message);
      } else {
        throw new Error('Unsupported campaign message');
      }
    } catch {
      if (legacy?.trackingSheetId && legacy.campaignId) {
        await updateCampaignJobStatus(legacy.trackingSheetId, legacy.campaignId, {
          status: 'failed',
          error: 'Campaign processing failed',
        });
      }
      // Throw to preserve SQS retries and DLQ handling. Provider details and queue bodies stay private.
      throw new Error('Campaign processing failed');
    }
  }
  return {
    statusCode: 200,
    body: JSON.stringify(event.Records?.length ? 'Processed successfully' : 'No records to process'),
  };
}
