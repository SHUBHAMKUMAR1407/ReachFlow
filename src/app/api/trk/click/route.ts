import { NextRequest, NextResponse } from 'next/server';
import { markSeen } from '@/lib/sheets';
import { verifyTrackingParameters } from '@/lib/tracking';

export async function GET(req: NextRequest) {
  const claims = verifyTrackingParameters('click', new URL(req.url).searchParams);
  if (!claims) {
    return NextResponse.json({ error: 'Invalid tracking link' }, { status: 403 });
  }
  if (claims.sheetId) {
    try {
      await markSeen(claims.sheetId, claims.emailId, claims.sheetName);
    } catch {
      console.warn('[Tracking] Click event could not be recorded');
    }
  }
  return NextResponse.redirect(claims.target, {
    status: 302,
    headers: { 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' },
  });
}
