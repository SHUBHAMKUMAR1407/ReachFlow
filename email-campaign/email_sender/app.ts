import {
  CreateSecretCommand,
  GetSecretValueCommand,
  paginateListSecrets,
  SecretsManagerClient,
  UpdateSecretCommand,
} from '@aws-sdk/client-secrets-manager';
import Imap from 'imap';
import juice from 'juice';
import { simpleParser, type ParsedMail } from 'mailparser';
import { setTimeout as pause } from 'node:timers/promises';
import { escapeSheetName, getSheetsClient } from '../../src/lib/sheets';
import { normalizeSpreadsheetId } from '../../src/lib/input-validation';
import { createProvider } from '../mail';

const prefix = 'email-campaign/';
const header = [
  'Company Name',
  'HR Name',
  'HR Email',
  'Profile',
  'Email Sent',
  'Sent Date',
  'Replied',
  'Reply Date',
  'FollowUpCount',
  'LastFollowUpDate',
  'ConversationStatus',
];

interface Campaign {
  spreadsheet_id: string;
  sheet_name?: string;
  subject: string;
  html_content: string;
  run_now?: boolean;
}

export function parseCampaign(body: string): Campaign {
  const data = JSON.parse(body);
  if (
    typeof data?.subject !== 'string' ||
    typeof data.html_content !== 'string' ||
    (data.sheet_name !== undefined && typeof data.sheet_name !== 'string')
  )
    throw new Error('Invalid campaign');
  // Do not persist transport credentials from API callers.
  return {
    spreadsheet_id: normalizeSpreadsheetId(data.spreadsheet_id),
    sheet_name: data.sheet_name,
    subject: data.subject,
    html_content: data.html_content,
    run_now: data.run_now === true,
  };
}

function day(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function followUpDue(row: string[], today: string) {
  if (
    !row[2]?.trim() ||
    row[4]?.trim().toUpperCase() !== 'Y' ||
    row[6]?.trim().toUpperCase() === 'Y' ||
    /unsubscribe|ai responded|manual reply sent/i.test(row[10] || '')
  )
    return false;
  const count = Number(row[8] || 0);
  if (!Number.isInteger(count) || count < 0 || count >= 4) return false;
  const valid = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && day(new Date(s)) === s;
  if (!valid(row[5])) return false;
  const last = valid(row[9]) ? row[9] : row[5];
  return Date.parse(today) - Date.parse(last) >= 2 * 86400000;
}

export function conversationStatus(row: string[]) {
  if (row[6]?.trim().toUpperCase() === 'Y') {
    if (/unsubscribe/i.test(row[10])) return 'Unsubscribed';
    if (/ai responded/i.test(row[10])) return 'AI Responded';
    if (/needs manual review/i.test(row[10])) return 'Needs Manual Review';
    return 'Replied';
  }
  const count = Number(row[8] || 0);
  if (count >= 4) return 'Max Follow-ups Reached';
  return count ? 'Follow-up ' + count : 'No Reply';
}

export function initialHtml(template: string, [company, name, , role]: string[]) {
  return juice(
    template
      .replaceAll('{{COMPANY_NAME}}', () => company || 'your company')
      .replaceAll('{{FIRST_NAME}}', () => name || 'there')
      .replaceAll('{{PROFILE}}', () => role || 'the role'),
  );
}

async function classify(reply: ParsedMail) {
  const { OPENROUTER_API_KEY, CALENDLY_LINK } = process.env;
  if (
    !OPENROUTER_API_KEY ||
    !CALENDLY_LINK ||
    /out of office|autoreply|automatic reply|away from my desk/i.test(reply.subject || '')
  ) {
    return 'NEUTRAL';
  }
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + OPENROUTER_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mistralai/mistral-7b-instruct:free',
        messages: [
          {
            role: 'system',
            content:
              'Classify recruitment outreach replies. Return only UNSUBSCRIBE for negative replies or removal requests, NEUTRAL for auto replies, bounces or questions requiring a human. For interest or acknowledgment, write a short friendly reply offering a 15-minute call via ' +
              CALENDLY_LINK +
              '. Never invent claims. Sign as ReachFlow Team from ReachFlow.',
          },
          { role: 'user', content: reply.text || reply.html || '' },
        ],
      }),
    });
    if (!response.ok) return 'NEUTRAL';
    const content: string = (await response.json()).choices[0].message.content.trim();
    return /^(UNSUBSCRIBE|NEUTRAL)$/i.test(content) ? content.toUpperCase() : content || 'NEUTRAL';
  } catch {
    return 'NEUTRAL';
  }
}

function fetchFolder(client: Imap, folder: string) {
  return new Promise<ParsedMail[]>((resolve, reject) => {
    client.openBox(folder, true, (error) => {
      if (error) return resolve([]);
      client.search(['ALL'], (error, ids) => {
        if (error) return reject(error);
        if (!ids.length) return resolve([]);
        const messages: Promise<ParsedMail>[] = [];
        const request = client.fetch(ids, { bodies: '', markSeen: false });
        request.on('message', (message) => {
          message.once('error', reject);
          message.on('body', (stream) => {
            const parsed = simpleParser(stream as import('node:stream').Readable);
            parsed.catch(reject);
            messages.push(parsed);
          });
        });
        request.once('error', reject);
        request.once('end', () => Promise.all(messages).then(resolve, reject));
      });
    });
  });
}

async function checkReplies(rows: string[][], onReply: (row: number, reply: ParsedMail) => Promise<void>) {
  const { SMTP_USER: user, SMTP_PASS: password, IMAP_HOST: host = 'imappro.zoho.in' } = process.env;
  if (!process.env.OPENROUTER_API_KEY || !user || !password) return;
  const contacts = new Map<string, number>();
  rows.forEach((row, index) => {
    if (
      row[2]?.trim() &&
      row[4]?.trim().toUpperCase() === 'Y' &&
      row[6]?.trim().toUpperCase() !== 'Y' &&
      /^\d{4}-\d{2}-\d{2}$/.test(row[5]) &&
      Number.isFinite(Date.parse(row[5]))
    ) {
      contacts.set(row[2].trim().toLowerCase(), index);
    }
  });
  if (!contacts.size) return;
  const options = { user, password, host, port: 993, tls: true, socketTimeout: 60000 };
  const client = new Imap(options);
  try {
    await new Promise<void>((resolve, reject) => {
      client.on('error', reject);
      client.once('ready', () => resolve());
      client.once('close', () => reject(new Error('IMAP closed')));
      client.connect();
    });
    for (const folder of ['INBOX', 'Junk', 'Spam']) {
      if (!contacts.size) break;
      const messages = await fetchFolder(client, folder);
      for (const message of messages) {
        const address = message.from?.value[0]?.address?.trim().toLowerCase();
        if (!address || !message.date) continue;
        const index = contacts.get(address);
        if (index === undefined || day(message.date) < rows[index][5]) continue;
        await onReply(index, message);
        contacts.delete(address);
      }
    }
  } finally {
    client.destroy();
  }
}

async function runCampaign(config: Campaign) {
  const { spreadsheet_id: spreadsheetId, sheet_name = 'Sheet1' } = config;
  const fallback =
    process.env.GOOGLE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_SERVICE_ACCOUNT_KEY_BASE64
      ? undefined
      : process.env.SERVICE_ACCOUNT_FILE || 'service-account.json';
  const values = getSheetsClient(process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || fallback).spreadsheets.values;
  const tab = escapeSheetName(sheet_name) + '!';
  const rows: string[][] = (await values.get({ spreadsheetId, range: tab + 'A1:K' })).data.values ?? [];
  async function update(index: number, column: string, cells: (string | number)[]) {
    await values.update({
      spreadsheetId,
      range: tab + column + (index + 1),
      valueInputOption: 'RAW',
      requestBody: { values: [cells] },
    });
    for (const [offset, value] of cells.entries())
      rows[index][column.charCodeAt(0) - 65 + offset] = String(value);
  }
  rows[0] ??= [];
  if (header.some((label, i) => rows[0][i] !== label)) await update(0, 'A', header);
  const from = process.env.SMTP_USER;
  if (!from) throw new Error('Missing SMTP_USER');
  const transport = createProvider('smtp', { ...process.env, SMTP_PORT: process.env.SMTP_PORT || '587' });
  const today = day();
  const send = async (to: string, subject: string, html: string, text?: string) => {
    const response = await transport.send({ from, fromName: 'ReachFlow Team', to, subject, html, text });
    return response.success;
  };
  try {
    await checkReplies(rows, async (index, message) => {
      const action = await classify(message);
      let status = 'Needs Manual Review';
      if (action === 'UNSUBSCRIBE') status = 'Unsubscribed';
      else if (
        action !== 'NEUTRAL' &&
        (await send(rows[index][2], 'Re: ' + (message.subject || ''), '', action))
      )
        status = 'AI Responded';
      await update(index, 'G', ['Y', day(message.date), '', '', status]);
    });
    for (let index = 1; index < rows.length; index++) {
      const row = rows[index];
      const [company, name, email, role] = row;
      if (!email?.trim()) continue;
      if (row[4]?.trim().toUpperCase() !== 'Y') {
        if (/unsubscribe/i.test(row[10] || '') || row[6]?.trim().toUpperCase() === 'Y') continue;
        if (!(await send(email, config.subject, initialHtml(config.html_content, row)))) continue;
        await update(index, 'E', ['Y', today]);
        await pause(1000);
      } else if (followUpDue(row, today)) {
        const body =
          "Dear {hr_name},\n\nI'm following up on my previous email about how ReachFlow can help streamline your {profile} hiring process at {company}.\n\nDid you get a chance to review the information? I'd be happy to answer any questions or schedule a quick 15-minute demo to show you how our platform works.\n\nLooking forward to hearing from you.\n\nBest regards,\nThe ReachFlow Team"
            .replaceAll('{hr_name}', () => name)
            .replaceAll('{company}', () => company)
            .replaceAll('{profile}', () => role);
        if (await send(email, 'Re: Opportunity for ' + role + ' at ' + company, '', body)) {
          await update(index, 'I', [Number(row[8] || 0) + 1, today]);
          await pause(1000);
        }
      }
      const status = conversationStatus(row);
      if (status !== row[10]) await update(index, 'K', [status]);
    }
  } finally {
    await transport.close?.();
  }
}

const secrets = new SecretsManagerClient({});
const headers = { 'Access-Control-Allow-Origin': '*' };

export async function lambda_handler(event: { httpMethod?: string; body?: string }) {
  if (event.httpMethod === 'POST') {
    try {
      const campaign = parseCampaign(event.body || '{}');
      const SecretId = prefix + campaign.spreadsheet_id;
      const SecretString = JSON.stringify(campaign);
      let action = 'updated';
      try {
        await secrets.send(new UpdateSecretCommand({ SecretId, SecretString }));
      } catch (error) {
        if (!(error instanceof Error && error.name === 'ResourceNotFoundException')) throw error;
        await secrets.send(new CreateSecretCommand({ Name: SecretId, SecretString }));
        action = 'saved';
      }
      let message = 'Campaign configuration for ' + campaign.spreadsheet_id + ' ' + action + ' successfully!';
      if (campaign.run_now) {
        try {
          await runCampaign(campaign);
        } catch {
          return { statusCode: 500, headers, body: JSON.stringify({ detail: 'Immediate run failed' }) };
        }
        message += ' Immediate run executed.';
      }
      return { statusCode: 200, headers, body: JSON.stringify({ message }) };
    } catch {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ detail: 'Unable to save campaign configuration' }),
      };
    }
  }
  for await (const page of paginateListSecrets(
    { client: secrets },
    { Filters: [{ Key: 'name', Values: [prefix] }] },
  )) {
    for (const secret of page.SecretList ?? []) {
      if (!secret.Name?.startsWith(prefix)) continue;
      try {
        const stored = await secrets.send(new GetSecretValueCommand({ SecretId: secret.Name }));
        await runCampaign(parseCampaign(stored.SecretString || '{}'));
      } catch {
        console.error('Scheduled campaign failed');
      }
    }
  }
  return { statusCode: 200, body: JSON.stringify('All scheduled workflows completed.') };
}
