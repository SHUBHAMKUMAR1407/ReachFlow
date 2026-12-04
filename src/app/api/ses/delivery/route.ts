import { getAuthMode } from '@/lib/auth/mode';
import { getPersistenceMode } from '@/lib/database/config';
import { NextRequest } from 'next/server';
import { markDelivered } from '@/lib/sheetsClient';

import { verifySnsSignature, handleSubscriptionConfirmation, extractSesEvent, parseSnsMessage } from '@/lib/sns-validator';

async function updateDelivered(emailId: string | undefined, spreadsheetId?: string) {
  if (!emailId) return;
  const sheetId = spreadsheetId || process.env.DEFAULT_TRACKING_SHEET_ID || '';
  if (!sheetId) {
    console.warn('[DELIVERY] No spreadsheet ID configured');
    return;
  }
  await markDelivered(sheetId, emailId);
}

export async function POST(req: NextRequest) {
  const body = parseSnsMessage(await req.json().catch(() => null));
  if (!body) return new Response('Bad Request', { status: 400 });
  if (!(await verifySnsSignature(body))) {
    return new Response('Invalid SNS signature', { status: 403 });
  }
  if (body.Type === 'SubscriptionConfirmation') {
    const ok = await handleSubscriptionConfirmation(body);
    return Response.json({ ok }, { status: ok ? 200 : 502 });
  }
  if (body.Type !== 'Notification') return new Response('Bad Request', { status: 400 });
  try {
    const sesEvent = extractSesEvent(body);
    const emailIdHeader = sesEvent?.mail?.headers?.find((h) => h.name?.toLowerCase() === 'x-email-id');
    const sheetIdHeader = sesEvent?.mail?.headers?.find((h) => h.name?.toLowerCase() === 'x-sheet-id');
    const emailId = emailIdHeader?.value;
    const sheetId = sheetIdHeader?.value;
    if (emailId && getPersistenceMode() === 'postgres') {
      const { recordProviderEvent } = await import('@/lib/database/events');
      await recordProviderEvent(emailId, { type: 'DELIVERED', provider: 'ses', providerEventId: body.MessageId!, providerMessageId: sesEvent.mail?.messageId });
      if (!sheetId || getAuthMode() === 'users') return Response.json({ ok: true });
    }
    await updateDelivered(emailId, sheetId);
    return Response.json({ ok: true });
  } catch {
    console.error('Delivery webhook parse error');
    return new Response('Bad Request', { status: 400 });
  }
}
