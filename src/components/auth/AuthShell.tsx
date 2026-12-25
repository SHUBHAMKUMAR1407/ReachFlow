import Link from 'next/link';
import { ArrowUpRight, Check, Send, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';

export function AuthWordmark() {
  return <Link href="/" className="rf-auth-wordmark" aria-label="ReachFlow home"><span className="rf-auth-logo"><Send size={18} strokeWidth={2.2} aria-hidden="true" /></span><span>ReachFlow<span className="rf-auth-wordmark-dot">.</span></span></Link>;
}

export function AuthBrandPanel() {
  return <aside className="rf-auth-brand" aria-label="About ReachFlow">
    <AuthWordmark />
    <div className="rf-auth-art" aria-hidden="true">
      <svg viewBox="0 0 460 390" fill="none" className="rf-auth-illustration">
        <defs>
          <linearGradient id="rf-orbit" x1="40" y1="20" x2="420" y2="390" gradientUnits="userSpaceOnUse"><stop stopColor="#818CF8" /><stop offset=".5" stopColor="#4F46E5" /><stop offset="1" stopColor="#1E1B4B" /></linearGradient>
          <linearGradient id="rf-envelope" x1="130" y1="120" x2="350" y2="300" gradientUnits="userSpaceOnUse"><stop stopColor="#C7D2FE" /><stop offset=".45" stopColor="#818CF8" /><stop offset="1" stopColor="#4F46E5" /></linearGradient>
          <linearGradient id="rf-flap" x1="180" y1="110" x2="280" y2="220" gradientUnits="userSpaceOnUse"><stop stopColor="#EEF2FF" /><stop offset="1" stopColor="#A5B4FC" /></linearGradient>
          <radialGradient id="rf-light"><stop stopColor="#6366F1" stopOpacity=".4" /><stop offset="1" stopColor="#6366F1" stopOpacity="0" /></radialGradient>
        </defs>
        <circle cx="230" cy="195" r="190" fill="url(#rf-light)" />
        <ellipse cx="225" cy="206" rx="209" ry="100" transform="rotate(-28 225 206)" stroke="#A5B4FC" strokeOpacity=".16" />
        <ellipse cx="225" cy="206" rx="170" ry="155" transform="rotate(-28 225 206)" stroke="#A5B4FC" strokeOpacity=".12" />
        <path d="M-28 283C67 177 125 329 261 266C368 217 397 86 490 133" stroke="url(#rf-orbit)" strokeWidth="56" strokeLinecap="round" />
        <path d="M-28 256C67 150 125 302 261 239C368 190 397 59 490 106" stroke="#C7D2FE" strokeOpacity=".5" strokeWidth="1.5" />
        <g transform="rotate(-12 231 190)">
          <rect x="139" y="105" width="198" height="147" rx="17" fill="#080D2A" fillOpacity=".35" transform="translate(6 15)" />
          <rect x="134" y="100" width="198" height="147" rx="17" fill="url(#rf-envelope)" stroke="#C7D2FE" />
          <path d="M137 112L219 181C227 188 238 188 246 181L329 112" fill="url(#rf-flap)" />
          <path d="M137 237L201 180M329 237L265 180" stroke="#E0E7FF" strokeOpacity=".65" />
          <path d="M137 112L219 181C227 188 238 188 246 181L329 112" stroke="#EEF2FF" strokeWidth="2" strokeLinejoin="round" />
        </g>
        <circle cx="99" cy="124" r="5" fill="#A5B4FC" /><circle cx="368" cy="271" r="4" fill="#C4B5FD" /><circle cx="362" cy="82" r="2" fill="#C7D2FE" />
        <path d="M78 246v12m-6-6h12M330 45v8m-4-4h8" stroke="#A5B4FC" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <div className="rf-auth-delivery"><span><Check size={12} strokeWidth={3} /></span>Made for meaningful connections<ArrowUpRight size={13} /></div>
    </div>
    <div className="rf-auth-brand-copy"><span className="rf-auth-eyebrow">A little smarter. A lot further.</span><h2>Send smarter.<br />{' '}Reach further.</h2><p>Professional email outreach, tracking and automation from one secure workspace.</p></div>
    <div className="rf-auth-brand-bottom"><span className="rf-auth-brand-line" /><span><ShieldCheck size={14} aria-hidden="true" />Your connections, thoughtfully managed.</span></div>
  </aside>;
}

export function AuthShell({ children }: { children: ReactNode }) {
  return <main className="rf-auth-page"><div className="rf-auth-frame"><div className="rf-auth-shell"><AuthBrandPanel />{children}</div></div><p className="rf-auth-page-caption">Smarter Outreach. Meaningful Connections.</p></main>;
}

export function AuthFormCard({ children, modeLink }: { children: ReactNode; modeLink: { href: string; label: string } }) {
  return <section className="rf-auth-form-panel" aria-labelledby="auth-heading"><header className="rf-auth-panel-header"><div className="rf-auth-mobile-wordmark"><AuthWordmark /></div><Link href={modeLink.href} className="rf-auth-mode-link">{modeLink.label}<ArrowUpRight size={12} aria-hidden="true" /></Link></header><div className="rf-auth-form-content">{children}</div><div className="rf-auth-panel-footnote"><ShieldCheck size={13} aria-hidden="true" />A secure space for your next connection.</div></section>;
}
