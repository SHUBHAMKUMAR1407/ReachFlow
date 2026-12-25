import { dashboardContext } from '@/lib/dashboard/context';
import { templateGallery } from '@/lib/management/templates';
import { TemplateLibrary } from '@/components/management/TemplateLibrary';
import { LegacyNotice, PageHeader } from '@/components/dashboard/Shared';
import { ManagementError } from '@/lib/management/validation';
import Link from 'next/link';

export default async function Page({ searchParams }:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const ctx = await dashboardContext('template:read');
  if (!ctx) return <><PageHeader title="Email templates" description="Manage saved designs." /><LegacyNotice /></>;
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries(await searchParams)) if (typeof value === 'string') query.set(key,value);
  if (query.get('archived') === 'true') query.set('source','trash');
  if (query.has('q')) query.set('q',query.get('q')!.slice(0,150));
  if (query.get('sort') === 'updated') {
    if (query.get('order') === 'asc') query.set('sort','oldest');
    else query.delete('sort');
  }
  let data;
  try {
    data = await templateGallery(ctx,query);
  } catch (error) {
    if (!(error instanceof ManagementError)) throw error;
    return <div className="rf-dash-panel rf-manage-form"><h1>Email templates</h1><p role="alert">{error.message}</p>
      <Link href="/app/templates" className="rf-dash-text-link">Clear filters</Link></div>;
  }
  return <TemplateLibrary key={ctx.workspaceId+':'+query} initial={data} query={query.toString()} />;
}
