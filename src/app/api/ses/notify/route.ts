import { getAuthMode } from '@/lib/auth/mode';
import { getPersistenceMode } from '@/lib/database/config';
import { NextRequest, NextResponse } from 'next/server'
import { verifySnsSignature, handleSubscriptionConfirmation, extractSesEvent, parseSnsMessage } from '@/lib/sns-validator'
import { markDelivered, markBounced, markComplaint } from '@/lib/sheets'

async function safeParseBody(req: NextRequest): Promise<unknown> {
  try {
    const text = await req.text()
    return JSON.parse(text)
  } catch {
    try {
      return await req.json()
    } catch {
      return null
    }
  }
}

export async function POST(req: NextRequest) {
  const payload = parseSnsMessage(await safeParseBody(req))
  if (!payload) {
    return NextResponse.json({ ok: false, error: 'Invalid SNS payload' }, { status: 400 })
  }

  if (!(await verifySnsSignature(payload))) {
    return NextResponse.json({ ok: false, error: 'Invalid SNS signature or topic' }, { status: 403 })
  }

  if (payload.Type === 'SubscriptionConfirmation') {
    const confirmed = await handleSubscriptionConfirmation(payload)
    return NextResponse.json({ ok: confirmed, type: 'SubscriptionConfirmation' })
  }

  if (payload.Type !== 'Notification') {
    return NextResponse.json({ ok: true, message: 'Ignored non-notification' })
  }

  try {
    const event = extractSesEvent(payload)
    const notifType = event.notificationType || event.eventType || ''
    console.log("[SES Notify] Received notification type: [redacted]")
    
    // Try multiple ways to extract tags
    const tags = event.mail?.tags || {}
    
    // SES tags can be in different formats - try all possibilities
    const emailId: string | undefined =
      (tags.emailId && (Array.isArray(tags.emailId) ? tags.emailId[0] : tags.emailId)) ||
      (tags['X-Email-Id'] && (Array.isArray(tags['X-Email-Id']) ? tags['X-Email-Id'][0] : tags['X-Email-Id'])) ||
      event.mail?.commonHeaders?.['X-Email-Id']
    
    const sheetId: string | undefined =
      (tags.sheetId && (Array.isArray(tags.sheetId) ? tags.sheetId[0] : tags.sheetId)) ||
      (tags['X-Sheet-Id'] && (Array.isArray(tags['X-Sheet-Id']) ? tags['X-Sheet-Id'][0] : tags['X-Sheet-Id'])) ||
      event.mail?.commonHeaders?.['X-Sheet-Id']
    
    const sheetName: string | undefined =
      (tags.sheetName && (Array.isArray(tags.sheetName) ? tags.sheetName[0] : tags.sheetName)) ||
      (tags['X-Sheet-Name'] && (Array.isArray(tags['X-Sheet-Name']) ? tags['X-Sheet-Name'][0] : tags['X-Sheet-Name'])) ||
      event.mail?.commonHeaders?.['X-Sheet-Name']

    console.log("[SES Notify] Extracted - emailId: [redacted], sheetId: [redacted], sheetName: [redacted]")

    if (emailId && getPersistenceMode() === 'postgres') {
      const { recordProviderEvent } = await import('@/lib/database/events');
      const type = /^reject$/i.test(notifType) ? 'REJECTED' : /^delivery$/i.test(notifType) ? 'DELIVERED' : /^bounce$/i.test(notifType) ? 'BOUNCED' : /^complaint$/i.test(notifType) ? 'COMPLAINED' : null;
      if (type) await recordProviderEvent(emailId, { type, bounceClass: event.bounce?.bounceType, provider: 'ses', providerEventId: payload.MessageId!, providerMessageId: event.mail?.messageId });
      if (!sheetId || getAuthMode() === 'users') return NextResponse.json({ ok: true });
    }

    if (!emailId || !sheetId) {
      console.warn("[SES Notify] Missing emailId or sheetId. emailId: [redacted], sheetId: [redacted]")
      return NextResponse.json({ ok: false, error: 'Missing emailId or sheetId in tags' }, { status: 200 })
    }

    if (/delivery/i.test(notifType)) {
      console.log("[SES Notify] Processing delivery event for emailId=[redacted]")
      await markDelivered(sheetId, emailId, sheetName || 'Sheet1')
      console.log("[SES Notify] Successfully marked delivered for emailId=[redacted]")
    } else if (/bounce/i.test(notifType)) {
      const reasons = event.bounce?.bouncedRecipients?.map((r) => r.diagnosticCode || r.status) || []
      console.log("[SES Notify] Processing bounce event for emailId=[redacted], reasons: [redacted]")
      await markBounced(sheetId, emailId, reasons.join('; ') || 'Bounced', sheetName || 'Sheet1')
      console.log("[SES Notify] Successfully marked bounced for emailId=[redacted]")
    } else if (/complaint/i.test(notifType)) {
      console.log("[SES Notify] Processing complaint event for emailId=[redacted]")
      await markComplaint(sheetId, emailId, sheetName || 'Sheet1')
      console.log("[SES Notify] Successfully marked complaint for emailId=[redacted]")
    } else {
      console.log("[SES Notify] Unknown notification type: [redacted], ignoring")
    }

    return NextResponse.json({ ok: true })
  } catch {
    console.error('[SES Notify] Error processing notification')
    return NextResponse.json({ ok: false, error: 'Failed to process notification' }, { status: 500 })
  }
}
