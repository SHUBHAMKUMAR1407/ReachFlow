import { getAuthMode } from '@/lib/auth/mode';
import { getPersistenceMode } from '@/lib/database/config';
import { NextRequest } from 'next/server';
import { markBounced } from '@/lib/sheets';
import { verifySnsSignature, handleSubscriptionConfirmation, extractSesEvent, parseSnsMessage } from '@/lib/sns-validator';

async function markBounce(emailId: string | undefined, sheetId: string | undefined, reason: string | undefined) {
  if (!emailId || !sheetId) return;
  await markBounced(sheetId, emailId, reason || 'Unknown');
}

export async function POST(req: NextRequest) {
  const body = parseSnsMessage(await req.json().catch(() => null));
  if (!body) return new Response('Bad Request', { status: 400 });
  
  const isValid = await verifySnsSignature(body);
  if (!isValid) {
    return new Response('Forbidden', { status: 403 });
  }
  
  if (body.Type === 'SubscriptionConfirmation') {
    const ok = await handleSubscriptionConfirmation(body);
    return Response.json({ ok, subscribed: ok }, { status: ok ? 200 : 502 });
  }
  if (body.Type !== 'Notification') return new Response('Bad Request', { status: 400 });
  
  try {
    const sesEvent = extractSesEvent(body);
    const bounce = sesEvent?.bounce;
    const reason = bounce?.bounceType || bounce?.bounceSubType;
    const emailIdHeader = sesEvent?.mail?.headers?.find((h) => h.name?.toLowerCase() === 'x-email-id');
    const sheetIdHeader = sesEvent?.mail?.headers?.find((h) => h.name?.toLowerCase() === 'x-sheet-id');
    const emailId = emailIdHeader?.value;
    const sheetId = sheetIdHeader?.value;
    if (emailId && getPersistenceMode() === 'postgres') {
      const { recordProviderEvent } = await import('@/lib/database/events');
      await recordProviderEvent(emailId, { type: 'BOUNCED', provider: 'ses', providerEventId: body.MessageId!, providerMessageId: sesEvent.mail?.messageId });
      if (!sheetId || getAuthMode() === 'users') return Response.json({ ok: true });
    }
    await markBounce(emailId, sheetId, reason);
    return Response.json({ ok: true });
  } catch {
    console.error('Bounce webhook parse error');
    return new Response('Bad Request', { status: 400 });
  }
}
