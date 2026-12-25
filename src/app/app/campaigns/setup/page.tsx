import { permitted } from '@/lib/auth/permissions';
import { getDatabase } from '@/lib/database/client';
import { availableSenders } from '@/lib/database/sender';
﻿import { dashboardContext } from '@/lib/dashboard/context';
import Link from 'next/link';
import { WizardController } from '@/components/wizard/WizardController';
import { PageHeader, EmptyState } from '@/components/dashboard/Shared';
export default async function Page() {
 const ctx = await dashboardContext();
 if ((ctx && !permitted(ctx.role,'account:manage'))) return <EmptyState title="Sender setup requires an administrator" description="Ask an owner or admin to configure a verified sender." />;
 const senders=ctx?await availableSenders(getDatabase(),ctx.workspaceId):undefined;
 return <><PageHeader title="Sender setup and original wizard" description="Manage authorised senders in Settings. The original wizard remains available below." /><Link href="/app/settings/sending" className="rf-dash-button">Sending accounts</Link><WizardController senders={senders}/></>;
}

