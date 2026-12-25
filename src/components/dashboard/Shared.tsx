import Link from 'next/link';
import { ArrowRight, FolderOpen, Plus } from 'lucide-react';
import type { ReactNode } from 'react';

export function PageHeader({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return <div className="rf-dash-page-heading"><div><h1>{title}</h1><p>{description}</p></div>{children}</div>;
}
export function NewCampaignLink() { return <Link href="/app/campaigns/new" className="rf-dash-button"><Plus size={16} aria-hidden="true" />New campaign</Link>; }
export function EmptyState({ title, description, href, action }: { title: string; description: string; href?: string; action?: string }) {
  return <div className="rf-dash-empty"><span><FolderOpen size={25} strokeWidth={1.5} aria-hidden="true" /></span><h3>{title}</h3><p>{description}</p>{href && action && <Link href={href} className="rf-dash-button rf-dash-button-secondary">{action}<ArrowRight size={14} aria-hidden="true" /></Link>}</div>;
}
export function LegacyNotice() { return <EmptyState title="Your existing sending workflow, preserved" description="This module uses PostgreSQL workspace records. Sheets mode remains isolated and unchanged; no database is enabled automatically and no statistics are invented." href="/app/campaigns/new" action="Open campaign wizard" />; }
export function Pagination({ page, pages, href }: { page: number; pages: number; href: string }) {
  return <nav className="rf-dash-pagination" aria-label="Table pagination"><span>Page {page} of {Math.max(1, pages)}</span><div>{page > 1 && <Link href={`${href}?page=${page - 1}`}>Previous</Link>}{page < pages && <Link href={`${href}?page=${page + 1}`}>Next</Link>}</div></nav>;
}
export function formatDate(value: string): string { return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value)); }
