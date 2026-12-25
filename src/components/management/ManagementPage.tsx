import { ManagementError } from '@/lib/management/validation';
import Link from 'next/link';
import { dashboardContext } from '@/lib/dashboard/context';
import { permitted } from '@/lib/auth/permissions';
import { modulePermission, managementData } from '@/lib/management/queries';
import type { ManagementModule } from '@/lib/management/types';
import { PageHeader, LegacyNotice, NewCampaignLink } from '@/components/dashboard/Shared';
import { ManagementTable } from './ManagementTable';
import { AdvancedImport } from './AdvancedImport';
import { getDatabase } from '@/lib/database/client';
const descriptions: Record<ManagementModule,string> = {
 campaigns: 'Draft, schedule and manage outreach. Pausing or cancellation cannot recall provider-accepted or already in-flight messages.',
 contacts: 'A workspace-owned audience with tags, custom fields and authoritative suppression protection.',
 lists: 'Organise contacts without duplicating them. Removing a list never deletes its contacts.',
 templates: 'Reusable, editable content. Preview safely, then select a template in your campaign.',
 automation: 'Up to five ordered follow-ups per managed campaign. Edit content and delays while the campaign is a draft; pause steps without rewriting delivery history.',
 inbox: 'Detected reply events, with shared read/unread state. Full message bodies, mailbox synchronisation and direct replies are unavailable; conversation view shows recorded events only.',
 suppression: 'Unsubscribes, bounces, complaints and manual exclusions. No casual resubscription or suppression bypass.',
};
export async function ManagementPage({ module, searchParams }: { module: ManagementModule; searchParams: Promise<Record<string,string | string[] | undefined>> }) {
 const ctx = await dashboardContext(modulePermission[module]), title = module === 'lists' ? 'Contact lists' : module === 'inbox' ? 'Reply inbox' : module[0].toUpperCase() + module.slice(1);
 if (!ctx) return <><PageHeader title={title} description={descriptions[module]} /><LegacyNotice /></>;
 const query = await searchParams, params = new URLSearchParams(); for (const [key,value] of Object.entries(query)) if (typeof value === 'string') params.set(key,value);
 params.delete('export');params.delete('view');
 params.delete('workspaceId');
 let data;
 try {
   data = await managementData(ctx, module, params);
 } catch (error) {
   if (!(error instanceof ManagementError)) throw error;
   return <section className="rf-dash-panel rf-manage-form">
     <h2>{title}</h2><p role="alert" className="rf-manage-error">{error.message}</p>
     <Link className="rf-dash-text-link" href={'/app/' + module}>Clear filters</Link>
   </section>;
 }
 const manager = permitted(ctx.role,'suppression:manage');
 const lists = module === 'contacts' ? await getDatabase().contactList.findMany({ where: { workspaceId: ctx.workspaceId }, select: { id:true,name:true }, orderBy: { name:'asc' }, take:1000 }) : [];
 const pagination = (page:number) => { const next=new URLSearchParams(params);next.set('page',String(page));if(module==='automation')next.set('view','rules');return `/app/${module}?${next}`; };
 return <>{module==='automation' && <Link href='/app/automation' className='rf-dash-text-link'>Back to workflows</Link>}<PageHeader title={title} description={descriptions[module]}>{permitted(ctx.role,'campaign:write') && ['campaigns','automation'].includes(module) && <NewCampaignLink />}</PageHeader>{['contacts','lists'].includes(module) && <nav className="rf-manage-tabs" aria-label="Audience sections"><Link href="/app/contacts">Contacts</Link><Link href="/app/lists">Lists</Link>{manager && <Link href="/app/suppression">Suppression</Link>}</nav>}<form className="rf-manage-filter" action={`/app/${module}`}>{module==='automation' && <input type='hidden' name='view' value='rules' />}<label>Search<input name="q" defaultValue={params.get('q') || ''} placeholder={`Search ${module}`} maxLength={200} /></label><label>Sort<select name="sort" defaultValue={params.get('sort') || 'updated'}><option value="updated">{module === 'contacts' ? 'Created' : 'Updated'}</option>{['contacts','campaigns'].includes(module) && <option value="name">Name</option>}</select></label><label>Order<select name="order" defaultValue={params.get('order') || 'desc'}><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>{['campaigns','contacts','automation','inbox','suppression'].includes(module) && <label>Status<select name="status" defaultValue={params.get('status') || ''}><option value="">All</option>{(module === 'campaigns' ? ['DRAFT','SCHEDULED','RUNNING','PAUSED','COMPLETED','CANCELLED','FAILED'] : module === 'contacts' ? ['eligible','suppressed'] : module === 'automation' ? ['active','paused'] : module === 'inbox' ? ['unread'] : ['UNSUBSCRIBE','BOUNCE','COMPLAINT','MANUAL']).map(status=><option key={status} value={status}>{status === 'eligible' ? 'Not suppressed' : status}</option>)}</select></label>}{module === 'contacts' && <><label>List<select name="list" defaultValue={params.get('list') || ''}><option value="">All lists</option>{lists.map(list=><option key={list.id} value={list.id}>{list.name}</option>)}</select></label><label>Tag<input name="tag" defaultValue={params.get('tag') || ''} maxLength={50} /></label></>}{module === 'campaigns' && <><label>Created from (UTC)<input type="date" name="since" defaultValue={params.get('since') || ''} /></label><label>Through (UTC)<input type="date" name="until" defaultValue={params.get('until') || ''} /></label></>}{['campaigns','contacts','templates'].includes(module) && <label className="rf-manage-check"><input type="checkbox" name="archived" value="true" defaultChecked={params.get('archived') === 'true'} />Include archived</label>}<button className="rf-dash-button rf-dash-button-secondary">Apply filters</button><Link href={module==="automation"?"/app/automation?view=rules":`/app/${module}`} className="rf-dash-text-link">Reset</Link></form><div className="rf-manage-row"><p className="rf-dash-muted">Page {data.page} of {data.pages} · 25 rows per page</p>{permitted(ctx.role,'resources:export') && <a className="rf-dash-text-link" href={`/api/manage/${module}?${params}&export=csv`}>{module === 'contacts' ? 'Export filtered contacts as CSV (up to 5,000)' : 'Export this page as CSV'}</a>}</div>{module === 'contacts' && <AdvancedImport key={ctx.workspaceId} />}<ManagementTable key={`${ctx.workspaceId}:${params}`} module={module} data={data} manager={manager} edit={permitted(ctx.role,'campaign:write')} send={permitted(ctx.role,'campaign:send')} lists={lists} /><nav className="rf-dash-pagination" aria-label="Record pagination">{data.page>1 && <Link href={pagination(data.page-1)}>Previous</Link>}{data.page<data.pages && <Link href={pagination(data.page+1)}>Next</Link>}</nav></>;
}
