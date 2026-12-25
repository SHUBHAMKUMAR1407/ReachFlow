import Link from 'next/link';
import { ArrowRight, Check, Circle, ContactRound, Mail, Plug, Users } from 'lucide-react';
import { PerformanceChart } from './PerformanceChart';
import { PageHeader, NewCampaignLink } from './Shared';
import type { OverviewData } from '@/lib/dashboard/types';

export function DateRangeFilter({ days, href = '/app' }: { days: number; href?: string }) {
  return <nav className="rf-dash-date-filter" aria-label="Analytics date range">{[7, 30, 90].map(value => <Link key={value} href={`${href}?days=${value}`} aria-current={days === value ? 'page' : undefined}>Last {value} days</Link>)}</nav>;
}
export function MetricCards({ data }: { data: OverviewData }) {
  const m = data.metrics;
  const values = [
    ['Emails sent', m.sent.toLocaleString('en'), 'Provider acceptance, not inbox delivery'],
    ['Verified deliveries', m.delivered.toLocaleString('en'), 'Unique SES delivery events in the cohort'],
    ['Estimated open rate', m.tracked ? String(m.openRate)+'%' : 'N/A', m.opened+' observed / '+m.tracked+' tracked sends'],
    ['Estimated click rate', m.tracked ? String(m.clickRate)+'%' : 'N/A', m.clicked+' observed / '+m.tracked+' tracked sends'],
    ['Reply rate', `${m.replyRate}%`, `${m.replied} unique messages / ${m.sent} accepted`],
    ['Active campaigns', String(m.activeCampaigns), 'Stored Running / Scheduled status, all dates'],
  ];
  return <dl className="rf-dash-metrics">{values.map(([label, value, description]) => <div className="rf-dash-metric" key={label}><dt>{label}</dt><dd>{value}</dd><p>{description}</p></div>)}</dl>;
}
export function OverviewHeader({ canCreate = true, name, analytics = false, data }: { canCreate?: boolean; name: string; analytics?: boolean; data: OverviewData }) {
  return <><PageHeader title={analytics ? 'Campaign analytics' : `Welcome back, ${name.split(' ')[0] || 'there'}`} description={analytics ? 'A precise view of accepted sends and recorded engagement.' : 'A clear view of your outreach, and a thoughtful next step.'}>{canCreate && <NewCampaignLink />}</PageHeader><div className="rf-dash-overview-toolbar"><div><span className="rf-dash-live-dot" />Workspace data <small>UTC · {data.from.slice(0, 10)} to {data.through.slice(0, 10)}</small></div><DateRangeFilter days={data.days} href={analytics ? '/app/analytics' : '/app'} /></div><MetricCards data={data} /><PerformanceChart series={data.series} /></>;
}
export function QuickActions({admin = true}:{admin?:boolean}) {
  const links = [{ label: 'Create campaign', description: 'Open the sending wizard', href: '/app/campaigns/new', icon: Mail }, { label: 'Import contacts', description: 'Add your CSV recipients', href: '/app/contacts', icon: ContactRound }, { label: 'Email account setup', description: 'Review sender configuration', href: '/app/integrations', icon: Plug }, { label: 'Manage workspace', description: 'People, access and preferences', href: '/app/settings', icon: Users }];
  return <section className="rf-dash-panel"><div className="rf-dash-panel-heading"><h2>Make your next move</h2><span className="rf-dash-muted">Quick actions</span></div><div className="rf-dash-quick-actions">{links.filter(link=>admin || link.href!=="/app/integrations").map(({ label, description, href, icon: Icon }) => <Link key={href} href={href}><span><Icon size={19} aria-hidden="true" /></span><div><b>{label}</b><small>{description}</small></div><ArrowRight size={14} aria-hidden="true" /></Link>)}</div></section>;
}
export function OnboardingChecklist({ data, verified }: { data: OverviewData; verified: boolean }) {
  const checks = [['Account verified', verified], ['Workspace created', true], ['Active email account saved', data.metrics.accounts > 0], ['Contacts imported', data.metrics.contacts > 0], ['First campaign created', data.metrics.campaigns > 0]] as const;
  return <section className="rf-dash-panel rf-dash-checklist"><div className="rf-dash-panel-heading"><div><h2>Your workspace, taking shape</h2><p>Completed from actual account and database state.</p></div><span className="rf-dash-subtle-badge">{checks.filter(([, done]) => done).length} / {checks.length}</span></div><ul>{checks.map(([label, done]) => <li key={label}>{done ? <Check size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}<span>{label}</span><small>{done ? 'Complete' : 'Not yet'}</small></li>)}</ul><p className="rf-dash-chart-note">An active account record is not a live connection test. No integration is tested automatically.</p></section>;
}
