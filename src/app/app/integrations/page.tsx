import { permitted } from '@/lib/auth/permissions';
import Link from 'next/link';
import { Plug } from 'lucide-react';
import { dashboardContext } from '@/lib/dashboard/context';
import { getIntegrationStatuses } from '@/lib/dashboard/integrations';
import { EmptyState, LegacyNotice, PageHeader } from '@/components/dashboard/Shared';
export default async function Page() {
 const ctx = await dashboardContext();
 if (!ctx) return <LegacyNotice />;
 if ((ctx && !permitted(ctx.role,'account:manage'))) return <EmptyState title="Integration settings require an owner or admin" description="Platform configuration and email accounts are restricted to workspace managers." />;
 const statuses = await getIntegrationStatuses(ctx);
 return <><PageHeader title="Integrations" description="Configuration visibility without exposing credentials or making live provider requests." /><div className="rf-dash-integration-grid">{statuses.map(item => <section key={item.name} className="rf-dash-panel rf-dash-integration"><Plug size={21} aria-hidden="true" /><small>{item.scope}</small><h2>{item.name}</h2><span className={`rf-dash-status ${item.configured ? 'rf-dash-status-running' : ''}`}>{item.status}</span><p>{item.description}</p>{(item.name === 'Gmail'||item.name === 'SMTP'||item.name === 'AWS SES') && <Link className="rf-dash-text-link" href="/app/settings/sending">Manage sending accounts</Link>}</section>)}</div></>;
}
