'use client';
export default function ErrorState({ reset }: { reset: () => void }) {
  return <section className="rf-dash-panel"><p role="alert">Could not load team access.</p>
    <button type="button" className="rf-dash-button" onClick={reset}>Retry</button></section>;
}
