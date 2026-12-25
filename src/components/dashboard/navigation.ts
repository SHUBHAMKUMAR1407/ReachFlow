import type { Permission } from '@/lib/auth/permissions';
import { CreditCard, UsersRound, BarChart3, ContactRound, FileText, Inbox, LayoutDashboard, Mail, Plug, Settings2, ShieldCheck, Workflow } from 'lucide-react';
export const navigationPermissions: Record<string,Permission> = {
  '/app/billing':'billing:read', '/app/contacts':'contacts:read','/app/inbox':'contacts:read','/app/automation':'automation:read',
  '/app/templates':'template:read','/app/analytics':'analytics:read','/app/settings/sending':'account:manage',
  '/app/integrations':'integration:manage','/app/suppression':'suppression:manage','/app/team':'members:manage',
};
export const dashboardNavigation = [
  { href: '/app', label: 'Overview', icon: LayoutDashboard, group: 'Workspace' },
  { href: '/app/campaigns', label: 'Campaigns', icon: Mail, group: 'Workspace' },
  { href: '/app/contacts', label: 'Contacts', icon: ContactRound, group: 'Workspace' },
  { href: '/app/templates', label: 'Templates', icon: FileText, group: 'Workspace' },
  { href: '/app/inbox', label: 'Inbox', icon: Inbox, group: 'Workspace' },
  { href: '/app/automation', label: 'Automation', icon: Workflow, group: 'Workspace' },
  { href: '/app/analytics', label: 'Analytics', icon: BarChart3, group: 'Workspace' },
  { href: '/app/settings/sending', label: 'Sending accounts', icon: Mail, group: 'Preferences' },
  { href: '/app/integrations', label: 'Integrations', icon: Plug, group: 'Preferences' },
  { href: '/app/suppression', label: 'Suppression', icon: ShieldCheck, group: 'Preferences' },
  { href: '/app/team', label: 'Team members', icon: UsersRound, group: 'Preferences' },
  { href: '/app/billing', label: 'Billing', icon: CreditCard, group: 'Preferences' },
  { href: '/app/settings', label: 'Settings', icon: Settings2, group: 'Preferences' },
];
