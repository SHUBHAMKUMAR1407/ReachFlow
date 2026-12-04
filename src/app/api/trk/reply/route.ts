import { getPersistenceMode } from '@/lib/database/config';
import { NextRequest, NextResponse } from 'next/server';
import { markReplied } from '@/lib/sheets';

async function markDatabaseReply(request: Request, emailId: unknown): Promise<NextResponse> {
  const { getRequestWorkspaceContext, isUuid, AuthorizationError } = await import('@/lib/database/authorization');
  try {
    const context = await getRequestWorkspaceContext(request.headers, 'campaign:send');
    if (typeof emailId !== 'string' || !isUuid(emailId)) return NextResponse.json({ error: 'Invalid email identifier' }, { status: 400 });
    const { getDatabase } = await import('@/lib/database/client');
    const job = await getDatabase().emailJob.findFirst({ where: { deliveryId: emailId, workspaceId: context.workspaceId }, select: { id: true } });
    if (!job) return NextResponse.json({ error: 'Email not found' }, { status: 404 });
    const { recordProviderEvent } = await import('@/lib/database/events');
    await recordProviderEvent(emailId, { type: 'REPLIED', provider: 'operator', providerEventId: 'operator:' + emailId });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json({ error: 'Reply processing unavailable' }, { status: error instanceof AuthorizationError ? 403 : 503 });
  }
}


/**
 * Mark email as replied
 * Can be called directly or via webhook/IMAP checker
 * 
 * Usage:
 * GET /api/trk/reply?emailId=...&sheetId=...&sheetName=...
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const emailId = searchParams.get('emailId');
  const sheetId = searchParams.get('sheetId');
  const sheetName = searchParams.get('sheetName') || 'Sheet1';
  if (getPersistenceMode() === 'postgres') return markDatabaseReply(req, emailId);

  if (!emailId || !sheetId) {
    return NextResponse.json(
      { error: 'Missing emailId or sheetId' },
      { status: 400 }
    );
  }

  try {
    const success = await markReplied(sheetId, emailId, sheetName);
    
    if (success) {
      return NextResponse.json({
        success: true,
        message: 'Email marked as replied',
        emailId,
      });
    } else {
      console.error(`[REPLY] Failed to mark replied for emailId=${emailId}`);
      return NextResponse.json(
        { error: 'Failed to mark as replied. Check if emailId exists in sheet.' },
        { status: 500 }
      );
    }
  } catch {
    console.error('[REPLY] Reply event could not be recorded');
    return NextResponse.json(
      { error: 'Request failed'},
      { status: 500 }
    );
  }
}

/**
 * Mark email as replied (POST method)
 * Useful for webhooks or IMAP checkers
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { emailId, sheetId, sheetName } = body;
    if (getPersistenceMode() === 'postgres') return markDatabaseReply(req, emailId);

    if (!emailId || !sheetId) {
      return NextResponse.json(
        { error: 'Missing emailId or sheetId' },
        { status: 400 }
      );
    }

    const finalSheetName = sheetName || 'Sheet1';
    const success = await markReplied(sheetId, emailId, finalSheetName);
    
    if (success) {
      return NextResponse.json({
        success: true,
        message: 'Email marked as replied',
        emailId,
      });
    } else {
      return NextResponse.json(
        { error: 'Failed to mark as replied' },
        { status: 500 }
      );
    }
  } catch {
    console.error('[REPLY] Reply event could not be recorded');
    return NextResponse.json(
      { error: 'Request failed'},
      { status: 500 }
    );
  }
}

