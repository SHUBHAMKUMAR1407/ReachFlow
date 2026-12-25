import { permitted } from '@/lib/auth/permissions';
import Link from 'next/link';
import { getAuthMode } from '@/lib/auth/mode';
import { dashboardContext } from '@/lib/dashboard/context';
import { WorkspaceSettings } from '@/components/auth/WorkspaceSettings';
import { EmptyState } from '@/components/dashboard/Shared';
export default async function Page() {
 const ctx=await dashboardContext();
 const settings=getAuthMode() === 'users' ? <WorkspaceSettings embedded /> : <EmptyState title="Operator settings are managed on the server" description="Basic authentication and workspace bindings use deployment configuration. User sessions, invitations and switching remain available only in authenticated user mode." />;
 return <>{ctx && getAuthMode()==='users' && permitted(ctx.role,'billing:read') && <Link className="rf-dash-button" href="/app/billing">Plan and billing</Link>}{ctx && permitted(ctx.role,'audit:read') && <Link className="rf-dash-button" href="/app/settings/sending">Sending accounts and domains</Link>}{settings}</>;
}
