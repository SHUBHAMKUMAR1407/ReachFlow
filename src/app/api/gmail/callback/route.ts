import { NextRequest, NextResponse } from 'next/server';
import { googleSetup } from '@/lib/google/config';
import { consumeConsent, cookieName, gmailSession, saveMailbox } from '@/lib/google/connection';
import { exchangeGmailCode } from '@/lib/google/mail';

export async function GET(request: NextRequest) {
  const {origin, configured} = googleSetup();
  if (!origin || !configured) return new NextResponse('Google setup required', {status:503});
  function finish(status:string) {
    const destination = new URL('/app/settings/sending',origin!);
    destination.searchParams.set('gmail',status);
    const response = NextResponse.redirect(destination,303);
    response.headers.set('Cache-Control','no-store');
    response.headers.set('Referrer-Policy','no-referrer');
    response.cookies.set(cookieName,'',{path:'/api/gmail/callback',httpOnly:true,secure:destination.protocol==='https:',sameSite:'lax',maxAge:0});
    return response;
  }
  const params = request.nextUrl.searchParams;
  try {
    const session = await gmailSession(request.headers);
    const choice = await consumeConsent(session,params.get('state') || '',request.cookies.get(cookieName)?.value || '');
    if (params.has('error')) return finish('cancelled');
    const code = params.get('code');
    if (!code || code.length > 4096) return finish('failed');
    try {
      const grant = await exchangeGmailCode(code,request.cookies.get(cookieName)!.value,choice.replies);
      return finish(await saveMailbox(session.ctx,choice,grant));
    } catch { return finish('failed'); }
  } catch { return finish('expired'); }
}
