import { NextResponse } from 'next/server';
import { boundedText } from '@/lib/auth/body';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';
import { googleSetup } from '@/lib/google/config';
import { beginConsent, cookieName, lifetime, gmailSession } from '@/lib/google/connection';

export async function POST(request: Request) {
  const {origin, configured} = googleSetup();
  if (!configured || !origin) return NextResponse.json({error:'Google setup required'}, {status:503});
  if (request.headers.get('origin') !== origin || request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return NextResponse.json({error:'Open sending settings at ' + origin}, {status:403});
  try {
    const session = await gmailSession(request.headers);
    if (!await consumeAuthLimit('gmail-connect',session.ctx.userId,10,600))
      return NextResponse.json({error:'Try again in ten minutes.'}, {status:429});
    const body = JSON.parse(await boundedText(request,1024) || '{}');
    const {url, verifier} = await beginConsent(session,body);
    const response = NextResponse.json({url},{headers:{'Cache-Control':'no-store'}});
    response.cookies.set(cookieName,verifier,{
      httpOnly:true,secure:origin.startsWith('https:'),sameSite:'lax',path:'/api/gmail/callback',maxAge:lifetime,
    });
    return response;
  } catch {
    return NextResponse.json({error:'Refresh sending settings and check your administrator access.'}, {status:400});
  }
}
