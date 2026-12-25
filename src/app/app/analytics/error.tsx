'use client';
export default function Error({reset}:{reset:()=>void}) {
  return <div className="rf-dash-panel rf-manage-form">
    <h2 role="alert">Unable to load analytics</h2>
    <p>Try a shorter date range or refresh this report.</p>
    <button className="rf-dash-button" onClick={reset}>Try again</button>
  </div>;
}
