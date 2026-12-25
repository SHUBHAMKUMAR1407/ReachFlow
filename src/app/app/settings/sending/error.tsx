'use client';
export default function Error({reset}:{reset:()=>void}) {
  return <section className="rf-dash-panel rf-manage-form"><p role="alert">Sending settings could not be loaded. Check workspace permissions and the database migration.</p><button onClick={reset} className="rf-dash-button">Retry</button></section>;
}
