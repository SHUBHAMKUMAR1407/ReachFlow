'use client';
export default function ErrorPage({reset}:{reset:()=>void}){
  return <div className="rf-dash-panel"><p role="alert">Unable to load billing for this workspace.</p>
    <button className="rf-dash-button" onClick={reset}>Try again</button></div>;
}
