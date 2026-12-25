export default function Loading() {
 return <div className="rf-dash-loading" role="status" aria-label="Loading workspace"><div /><div className="rf-dash-metrics">{Array.from({ length: 6 }, (_, i) => <div key={i} />)}</div><div /><span className="sr-only">Loading workspace data…</span></div>;
}

