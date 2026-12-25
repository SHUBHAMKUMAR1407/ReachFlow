import { boundedText } from '@/lib/auth/body';
import { requireReauthentication, getUserWorkspaceContext } from '@/lib/auth/context';
import { getAuthMode } from '@/lib/auth/mode';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';
import { AuthorizationError } from '@/lib/database/authorization';
import { PlanError } from '@/lib/billing/catalog';
import { operate } from '@/lib/billing/service';
import { configured, object } from '@/lib/billing/stripe';

export async function POST(request:Request) {
  try {
    if (getAuthMode()!=='users' || request.headers.get('origin')!==new URL(process.env.AUTH_URL || '').origin) throw new AuthorizationError();
    const ctx=await getUserWorkspaceContext(request.headers,'billing:manage');
    if (!await consumeAuthLimit('billing',ctx.userId,20,600)) return Response.json({error:'Please try again later'},{status:429});
    const raw = await boundedText(request, 8192);
    if (raw === null) return Response.json({ error: 'Request too large' }, { status: 413 });
    const body=object(JSON.parse(raw));
    if (body.workspaceId!==ctx.workspaceId) throw new AuthorizationError();
    const session=await requireReauthentication(request.headers,body.password);
    if (session.user.id!==ctx.userId || session.session.activeWorkspaceId!==ctx.workspaceId) throw new AuthorizationError();
    if (!['configure','suspend','restore'].includes(String(body.action)) && !configured()) throw new PlanError('Stripe test billing is unavailable');
    const result=await operate(ctx,body);
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  } catch(error) {
    return Response.json({error:error instanceof PlanError ? error.message : 'Check your role, password and subscription status.'},
      {status:error instanceof AuthorizationError?403:409});
  }
}
