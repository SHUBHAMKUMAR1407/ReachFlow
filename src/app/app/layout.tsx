import type { ReactNode } from 'react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { getDashboardShellState } from '@/lib/dashboard/context';
export const dynamic = 'force-dynamic';
export default async function Layout({ children }: { children: ReactNode }) {
 const state = await getDashboardShellState();
 return <DashboardShell key={state.workspaceId || 'operator'} state={state}>{children}</DashboardShell>;
}
