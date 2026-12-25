'use client';
export default function DashboardError({ reset }: { reset: () => void }) {
 return <section className="rf-dash-empty" role="alert"><h2>Workspace data is temporarily unavailable</h2><p>Check your session and database configuration, then try again. No campaign was sent by loading this page.</p><button className="rf-dash-button" onClick={reset}>Try again</button></section>;
}
