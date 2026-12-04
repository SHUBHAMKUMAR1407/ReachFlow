import { NextRequest } from 'next/server';
import { markSeen } from '@/lib/sheets';
import { verifyTrackingParameters } from '@/lib/tracking';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const claims = verifyTrackingParameters('open', params);
  // Always return the image; only authenticated links may mutate campaign state.
  if (claims?.sheetId) {
    try {
      await markSeen(claims.sheetId, claims.emailId, claims.sheetName);
    } catch {
      console.warn('[Tracking] Open event could not be recorded');
    }
  }
  return new Response(PIXEL, {
    headers: {
      'Content-Type': 'image/gif',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
