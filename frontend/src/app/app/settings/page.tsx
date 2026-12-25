import { publicConfig, dashboardContext } from '@/data/api';
import { permitted } from '@/lib/auth/permissions';
import Link from 'next/link';
import { WorkspaceSettings } from '@/components/auth/WorkspaceSettings';
import { EmptyState } from '@/components/dashboard/Shared';
export default async function Page() {
 const ctx=await dashboardContext();
 const users = (await publicConfig()).mode === 'users';
 const settings=users ? <WorkspaceSettings embedded /> : <EmptyState title="Operator settings are managed on the server" description="Basic authentication and workspace bindings use deployment configuration. User sessions, invitations and switching remain available only in authenticated user mode." />;
 return <>{ctx && users && permitted(ctx.role,'billing:read') && <Link className="rf-dash-button" href="/app/billing">Plan and billing</Link>}{ctx && permitted(ctx.role,'audit:read') && <Link className="rf-dash-button" href="/app/settings/sending">Sending accounts and domains</Link>}{settings}</>;
}
