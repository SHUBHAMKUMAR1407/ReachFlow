import { unstable_rethrow } from 'next/navigation';
import { getAuthMode } from '@/lib/auth/mode';
import { googleSetup } from '@/lib/google/config';
import { teamData } from '@/lib/auth/workspaces';
import { getDatabase } from '@/lib/database/client';
import { AuthorizationError, requirePermission } from '@/lib/database/authorization';
import { availableSenders } from '@/lib/database/sender';
import { catalog } from '@/lib/billing/usage';
import { defaults } from '@/lib/billing/catalog';
import { billingDashboard } from '@/lib/billing/dashboard';
import { dashboardContext, getDashboardShellState } from '@/lib/dashboard/context';
import { getIntegrationStatuses } from '@/lib/dashboard/integrations';
import { getOverview, getCampaigns, getRecords, rangeDays, pageNumber } from '@/lib/dashboard/queries';
import { getReport } from '@/lib/management/reports';
import { campaignAnalytics } from '@/lib/management/analytics';
import { sendingDashboard } from '@/lib/management/sending';
import { workflowDashboard } from '@/lib/management/workflows';
import { readTemplate, templateGallery } from '@/lib/management/templates';
import { composerData, managementData, modulePermission } from '@/lib/management/queries';
import { integer, ManagementError } from '@/lib/management/validation';
import type { ManagementModule } from '@/lib/management/types';

export const dynamic = 'force-dynamic';

async function workspace() {
  const ctx = await dashboardContext();
  if (!ctx) throw new AuthorizationError();
  return ctx;
}

// Only the backend derives workspace identity. Page parameters are untrusted filters.
const resources = {
  access: async () => null,
  config: async () => ({ mode: getAuthMode(), google: googleSetup().configured }),
  plans: async () => getAuthMode() === 'users' ? catalog(getDatabase()) : defaults,
  shell: getDashboardShellState,
  context: async () => {
    const ctx = await dashboardContext();
    return ctx && { role: ctx.role, workspaceId: ctx.workspaceId };
  },
  overview: async (p: URLSearchParams) => getOverview(await workspace(), rangeDays(p.get('days'))),
  campaigns: async () => getCampaigns(await workspace()),
  records: async (p: URLSearchParams) => {
    const name = p.get('module') || '';
    if (!['contacts','templates','inbox','automation','suppression'].includes(name)) throw new ManagementError('Invalid module');
    return getRecords(await workspace(), name, pageNumber(p.get('page')));
  },
  management: async (p: URLSearchParams) => {
    const ctx = await workspace();
    const name = p.get('module') || '';
    if (!Object.hasOwn(modulePermission, name)) throw new ManagementError('Invalid module');
    const filters = new URLSearchParams(p.get('filters') || '');
    filters.delete('export');
    filters.delete('workspaceId');
    const data = await managementData(ctx, name as ManagementModule, filters);
    const lists = name === 'contacts' ? await getDatabase().contactList.findMany({
      where: { workspaceId: ctx.workspaceId }, select: { id:true, name:true }, orderBy: { name:'asc' }, take:1000,
    }) : [];
    return { data, lists };
  },
  composer: async (p: URLSearchParams) => composerData(await workspace(), p.get('id') || undefined),
  template: async (p: URLSearchParams) => readTemplate(await workspace(), p.get('id') || ''),
  templates: async (p: URLSearchParams) => templateGallery(await workspace(), p),
  workflows: async (p: URLSearchParams) => workflowDashboard(await workspace(), p.get('flow') || undefined,
    integer(Number(p.get('page') || 1), 1, 100000)),
  report: async (p: URLSearchParams) => getReport(await workspace(), p),
  campaign: async (p: URLSearchParams) => campaignAnalytics(await workspace(), p.get('id') || ''),
  senders: async () => {
    const ctx = await workspace();
    await requirePermission(ctx, 'account:manage');
    return availableSenders(getDatabase(), ctx.workspaceId);
  },
  sending: async () => sendingDashboard(await workspace()),
  integrations: async () => getIntegrationStatuses(await workspace()),
  team: async (p: URLSearchParams) => teamData(await workspace(), (p.get('q') || '').slice(0, 100)),
  billing: async () => billingDashboard(await workspace()),
};

type Wire<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Wire<T[K]> } : T;
export type PageData = { [K in keyof typeof resources]: Wire<Awaited<ReturnType<typeof resources[K]>>> };

export async function GET(request: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  if (!Object.hasOwn(resources, resource)) return new Response(null, { status: 404 });
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const data = await resources[resource as keyof PageData](new URL(request.url).searchParams);
    return Response.json(data, { headers });
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AuthorizationError) return Response.json({ error: 'Access denied' }, { status: 403, headers });
    if (error instanceof ManagementError) return Response.json({ error: error.message }, { status: 400, headers });
    throw error;
  }
}
