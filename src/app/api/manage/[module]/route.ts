import { PlanError } from '@/lib/billing/catalog';
import { manageWorkflow } from '@/lib/management/workflows';
import { getPersistenceMode } from '@/lib/database/config';
import { getAuthMode } from '@/lib/auth/mode';
import { requirePermission, getRequestWorkspaceContext, AuthorizationError } from '@/lib/database/authorization';
import { consumeAuthLimit } from '@/lib/auth/rate-limit';
import { contactCsv, managementData, composerData, contactActivity } from '@/lib/management/queries';
import { saveDraft, transitionCampaign, duplicateCampaign } from '@/lib/management/campaigns';
import { manageContact, manageList, manageTemplate, manageAutomation, manualSuppression, importContacts, saveAccount } from '@/lib/management/records';
import { ManagementError, object, id, csv } from '@/lib/management/validation';
import type { ManagementModule } from '@/lib/management/types';
import { getDatabase } from '@/lib/database/client';
import { templateGallery, readTemplate } from '@/lib/management/templates';
import { sendingDashboard } from '@/lib/management/sending';
import { reportCsv } from '@/lib/management/reports';
import { campaignCsv } from '@/lib/management/analytics';
const modules: ManagementModule[] = ['campaigns','contacts','lists','templates','automation','inbox','suppression'];
type Context = { params: Promise<{ module: string }> };
async function scope(request: Request) {
  if (getPersistenceMode() !== 'postgres') throw new ManagementError('Management requires PostgreSQL mode');
  if (request.method !== 'GET' && getAuthMode() === 'users' && request.headers.get('origin') !== new URL(process.env.AUTH_URL || '').origin) throw new AuthorizationError();
  return getRequestWorkspaceContext(request.headers);
}
function failure(error: unknown) {
  return Response.json({ error: error instanceof ManagementError || error instanceof PlanError ? error.message : 'Operation unavailable. Check permissions and try again.' }, { status: error instanceof PlanError ? 409 : error instanceof AuthorizationError ? 403 : error instanceof ManagementError ? 400 : 409 });
}
export async function GET(request: Request, context: Context) {
  try {
    const ctx = await scope(request), { module } = await context.params, params = new URL(request.url).searchParams;
    const exportRequest = params.has('export') || module === 'analytics' || module === 'campaign-report';
    if (exportRequest && getAuthMode() === 'users' && !await consumeAuthLimit('management-export',ctx.userId,20,600)) {
      return Response.json({error:'Export limit reached. Try later.'},{status:429,headers:{'Retry-After':'600'}});
    }
    if (module === 'templates' && params.has('library')) {
      if (params.get('library') !== 'true') throw new ManagementError('Invalid template library choice');
      const data = params.has('key') ? await readTemplate(ctx, params.get('key')!) : await templateGallery(ctx, params);
      return Response.json(data,{headers:{'Cache-Control':'private, no-store'}});
    }
    if(module==='accounts')return Response.json(await sendingDashboard(ctx),{headers:{'Cache-Control':'private, no-store'}});
    if (module === 'analytics') {
      const content=await reportCsv(ctx,params);
      return new Response(content,{headers:{
        'Content-Type':'text/csv; charset=utf-8',
        'Content-Disposition':'attachment; filename="reachflow-analytics.csv"',
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
      }});
    }
    if (module === 'campaign-report') return new Response(await campaignCsv(ctx,id(params.get('id'))),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="reachflow-campaign-report.csv"','Cache-Control':'no-store'}});
    if (module === 'composer') return Response.json(await composerData(ctx, params.get('id') || undefined), { headers: { 'Cache-Control': 'no-store' } });
    if (module === 'activity') return Response.json(await contactActivity(ctx, id(params.get('id'))));
    if (!modules.includes(module as ManagementModule)) throw new ManagementError('Unknown module');
    if (params.has('export')) await requirePermission(ctx, module === 'contacts' ? 'contacts:export' : 'resources:export');
    if (params.has('export') && params.get('export') !== 'csv') throw new ManagementError('Invalid export format');
    if (module === 'contacts' && params.get('export') === 'csv') {
      return new Response(await contactCsv(ctx, params), { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="reachflow-contacts.csv"', 'Cache-Control': 'no-store',
      } });
    }
    const data = await managementData(ctx, module as ManagementModule, params);
    if (params.get('export') === 'csv') {
      if (module === 'suppression') { const { requirePermission } = await import('@/lib/database/authorization'); await requirePermission(ctx, 'suppression:manage'); }
      const { rows } = data, keys = rows.length ? Object.keys(rows[0]).filter(key => !['attributes','editorBlocks','htmlBody','workspaceId','personalization'].includes(key) && typeof rows[0][key] !== 'object') : ['id'];
      return new Response(csv([keys, ...rows.map(row => keys.map(key => row[key]))]), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="reachflow-${module}-page-${data.page}.csv"`, 'Cache-Control': 'no-store' } });
    }
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request, context: Context) {
  try {
    const ctx = await scope(request), { module } = await context.params;
    if (getAuthMode() === 'users' && !await consumeAuthLimit('management-write', ctx.userId, 100, 600)) return Response.json({ error: 'Please try again later' }, { status: 429 });
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new ManagementError('Use application/json');
    }
    const reader = request.body?.getReader(); if (!reader) throw new ManagementError('Request body required');
    const chunks: Uint8Array[] = []; let length = 0;
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.byteLength; if (length > 1048576) { await reader.cancel(); throw new ManagementError('Request exceeds 1 MB'); } chunks.push(chunk.value); }
    const raw = Buffer.concat(chunks).toString('utf8');
    let body: Record<string, unknown>;
    try { body = object(JSON.parse(raw)); }
    catch { throw new ManagementError('Expected a JSON object'); }
    let result: unknown;
    if (module === 'accounts') {
      try {result=await saveAccount(ctx,body);}
      catch(error){
        if(error instanceof AuthorizationError || error instanceof ManagementError)throw error;
        throw new ManagementError('Sending settings unavailable. Review the host allowlist, deployment credentials and sender permissions.');
      }
    }
    else if (module === 'campaigns') result = body.action === 'test' ? await saveDraft(ctx, body, 'test') : body.action === 'save' ? await saveDraft(ctx, body) : body.action === 'duplicate' ? await duplicateCampaign(ctx, id(body.id)) : await transitionCampaign(ctx, body);
    else if (module === 'contacts') result = body.action === 'import' ? await importContacts(ctx, body) : await manageContact(ctx, body);
    else if (module === 'lists') result = await manageList(ctx, body);
    else if (module === 'templates') result = await manageTemplate(ctx, body);
    else if (module === 'automation' && body.workflow===true) result = await manageWorkflow(ctx,body);
    else if (module === 'automation') result = await manageAutomation(ctx, body);
    else if (module === 'suppression') result = await manualSuppression(ctx, body);
    else if (module === 'inbox') {
      const db = getDatabase(); const { requirePermission } = await import('@/lib/database/authorization');
      await requirePermission(ctx, 'contacts:write', db);
      if (body.action !== 'read' || typeof body.read !== 'boolean') throw new ManagementError('Invalid inbox action');
      const updated = await db.emailEvent.updateMany({ where: { id: id(body.id), workspaceId: ctx.workspaceId, type: 'REPLIED' }, data: { readAt: body.read ? new Date() : null } });
      if (!updated.count) throw new ManagementError('Reply unavailable'); result = { updated: true };
    } else throw new ManagementError('Unknown module');
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return failure(error); }
}
