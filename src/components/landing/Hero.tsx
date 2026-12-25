import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Check, CirclePlay, Mail, MousePointer2, ShieldCheck } from 'lucide-react';

export function EnvelopeVisual() {
  return <div className="rf-hero-visual" aria-hidden="true"><div className="rf-hero-orbit rf-hero-orbit-one" /><div className="rf-hero-orbit rf-hero-orbit-two" />
    <svg className="rf-hero-envelope" viewBox="0 0 560 460" fill="none">
      <defs><linearGradient id="landing-envelope-body" x1="130" y1="120" x2="400" y2="350" gradientUnits="userSpaceOnUse"><stop stopColor="#C7D2FE" /><stop offset=".48" stopColor="#818CF8" /><stop offset="1" stopColor="#4F46E5" /></linearGradient><linearGradient id="landing-envelope-flap" x1="170" y1="80" x2="330" y2="260" gradientUnits="userSpaceOnUse"><stop stopColor="#F1F5FF" /><stop offset="1" stopColor="#A5B4FC" /></linearGradient><linearGradient id="landing-ribbon" x1="15" y1="350" x2="530" y2="125" gradientUnits="userSpaceOnUse"><stop stopColor="#242258" /><stop offset=".5" stopColor="#6863DA" /><stop offset="1" stopColor="#282653" /></linearGradient></defs>
      <ellipse cx="282" cy="377" rx="140" ry="18" fill="#03081D" fillOpacity=".5" />
      <path d="M-20 327C91 212 158 410 315 314C430 244 443 111 578 129" stroke="url(#landing-ribbon)" strokeWidth="65" strokeLinecap="round" />
      <path d="M-20 294C91 179 158 377 315 281C430 211 443 78 578 96" stroke="#B7B3FF" strokeOpacity=".4" strokeWidth="1.5" />
      <g transform="rotate(-13 280 220)"><rect x="141" y="131" width="285" height="205" rx="23" fill="#080D2A" fillOpacity=".5" transform="translate(9 17)" /><rect x="133" y="117" width="285" height="205" rx="23" fill="url(#landing-envelope-body)" stroke="#C7D2FE" strokeWidth="1.5" /><path d="M139 134L258 235C268 244 282 244 292 235L412 134" fill="url(#landing-envelope-flap)" stroke="#E0E7FF" strokeWidth="2" /><path d="M140 310L232 229M411 310L318 229" stroke="#E0E7FF" strokeOpacity=".6" strokeWidth="1.5" /></g>
      <circle cx="96" cy="126" r="4" fill="#A5B4FC" /><circle cx="452" cy="335" r="5" fill="#C4B5FD" /><path d="M448 69v12m-6-6h12M116 364v10m-5-5h10" stroke="#C7D2FE" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
    <div className="rf-hero-mini rf-hero-mini-personal"><span className="rf-mini-icon"><Mail size={16} /></span><div><span>Make it personal</span><p>Hello, <b>{'{{firstName}}'}</b></p></div><Check size={14} className="rf-mini-check" /></div>
    <div className="rf-hero-mini rf-hero-mini-flow"><span className="rf-flow-dot" /><div><span>A thoughtful next step</span><p>Follow up. Keep the conversation going.</p></div></div>
    <div className="rf-hero-mini rf-hero-mini-note"><MousePointer2 size={14} /><span>Your message. A meaningful connection.</span></div>
  </div>;
}

export function Hero({ startHref }: { startHref: string }) {
  return <section className="rf-hero"><div className="rf-hero-light" aria-hidden="true" /><div className="rf-site-container rf-hero-grid"><div className="rf-hero-copy"><a href="#how-it-works" className="rf-hero-pill"><span />A more thoughtful way to reach out<ArrowUpRight size={12} aria-hidden="true" /></a><h1><span>Better Emails.</span><br /><span className="rf-headline-accent">Stronger<br className="rf-hero-heading-break" /> Connections.</span></h1><p className="rf-hero-description">Create personalised campaigns, automate your follow-ups and manage meaningful conversations from one powerful workspace.</p><div className="rf-hero-actions"><Link href={startHref} className="rf-site-button">Get started<ArrowRight size={16} aria-hidden="true" /></Link><a href="#how-it-works" className="rf-site-button rf-site-button-quiet"><CirclePlay size={17} aria-hidden="true" />See how it works</a></div><p className="rf-hero-assurance"><ShieldCheck size={14} aria-hidden="true" />Your outreach. Your workspace. More possibilities.</p></div><EnvelopeVisual /></div><div className="rf-site-container rf-hero-bottom"><span>Smarter Outreach. Meaningful Connections.</span><span>Built around your workflow<ArrowRight size={13} aria-hidden="true" /></span></div></section>;
}
