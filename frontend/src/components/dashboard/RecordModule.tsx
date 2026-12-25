import { dashboardContext, readPage } from '@/data/api';
import { pageNumber } from '@/lib/dashboard/pagination';
import { ContactImport } from './ContactImport';
import { EmptyState, LegacyNotice, PageHeader, Pagination, formatDate } from './Shared';
const modules = {
 contacts: { title: 'Contacts', description: 'Workspace contacts. CSV import is available below; list editing and synchronisation are planned.', headers: ['Email', 'Name', 'Company', 'Added (UTC)'] },
 templates: { title: 'Email templates', description: 'Saved template records. Use the campaign wizard for the working visual and HTML editors; standalone template management is planned.', headers: ['Name', 'Subject', 'Updated (UTC)'] },
 inbox: { title: 'Reply activity', description: 'Recorded reply events, not a live mailbox. Conversation bodies and reply composition are planned.', headers: ['Contact', 'Campaign', 'Source', 'Recorded (UTC)'] },
 automation: { title: 'Follow-up automation', description: 'Saved follow-up rules. Use the campaign wizard for supported follow-up configuration; standalone rule editing is planned.', headers: ['Campaign', 'Step', 'Delay', 'Reply behaviour', 'State'] },
 suppression: { title: 'Suppression', description: 'Persistent unsubscribe, bounce and complaint protection. This view is read-only; active suppressions cannot be bypassed here.', headers: ['Email', 'Reason', 'State', 'Suppressed (UTC)'] },
} as const;
export async function RecordModule({ module, page: requestedPage }: { module: keyof typeof modules; page?: string }) {
 const config = modules[module], ctx = await dashboardContext(), page = pageNumber(requestedPage);
 if (!ctx) return <><PageHeader title={config.title} description={config.description} /><LegacyNotice /></>;
 const data = await readPage('records', { module, page: String(page) });
 return <><PageHeader title={config.title} description={config.description} />{module === 'contacts' && <ContactImport />}<section className="rf-dash-panel"><div className="rf-dash-panel-heading"><h2>{config.title}</h2><span className="rf-dash-subtle-badge">{data.total} records</span></div>{data.rows.length ? <><div className="rf-dash-table-scroll"><table><caption className="sr-only">{config.title} in your authorised workspace</caption><thead><tr>{config.headers.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{data.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{config.headers[column]?.includes('(UTC)') ? formatDate(cell) : cell}</td>)}</tr>)}</tbody></table></div><Pagination page={page} pages={Math.ceil(data.total / 20)} href={`/app/${module}`} /></> : <EmptyState title={page > 1 ? 'No records on this page' : `No ${config.title.toLowerCase()} yet`} description="Only records belonging to your selected workspace appear here." />}</section></>;
}
