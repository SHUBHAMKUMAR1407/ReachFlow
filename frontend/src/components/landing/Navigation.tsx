'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { AuthWordmark } from '@/components/auth/AuthShell';

const links = [['Features', '#features'], ['How it works', '#how-it-works'], ['Integrations', '#integrations'], ['Security', '#security'], ['Pricing', '/pricing']];
export function Navigation({ userMode }: { userMode: boolean }) {
  const [signedIn, setSignedIn] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!userMode) return;
    const controller = new AbortController();
    fetch('/api/auth/get-session', { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) return;
      const value: unknown = await response.json();
      if (value && typeof value === 'object' && 'user' in value && value.user && typeof value.user === 'object' && 'emailVerified' in value.user) setSignedIn(value.user.emailVerified === true);
    }).catch(() => { /* The public site remains usable when auth is not configured. */ });
    return () => controller.abort();
  }, [userMode]);
  const start = signedIn || !userMode ? '/app' : '/register';
  const signIn = signedIn ? '/onboarding' : userMode ? '/login' : '/app';
  return <header className="rf-site-header"><nav className="rf-site-container rf-site-nav" aria-label="Main navigation"><AuthWordmark />
    <div className="rf-desktop-links">{links.map(([title, href]) => <a key={href} href={href.startsWith("#")?"/"+href:href}>{title}</a>)}</div>
    <div className="rf-nav-actions"><Link href={signIn} className="rf-nav-signin">{signedIn ? 'Workspace settings' : 'Sign in'}</Link><Link href={start} className="rf-site-button rf-site-button-small">{signedIn ? 'Open workspace' : 'Get started'}<ArrowUpRight size={14} aria-hidden="true" /></Link></div>
    <details className="rf-mobile-nav" ref={menu} onKeyDown={event => { if (event.key === 'Escape' && menu.current) { menu.current.open = false; menu.current.querySelector('summary')?.focus(); } }}>
      <summary aria-label="Toggle navigation" aria-controls="landing-mobile-links"><Menu className="rf-menu-icon" size={22} aria-hidden="true" /><X className="rf-close-icon" size={22} aria-hidden="true" /></summary>
      <div id="landing-mobile-links" className="rf-mobile-nav-links" onClick={event => { if (event.target instanceof Element && event.target.closest('a') && menu.current) menu.current.open = false; }}>
        {links.map(([title, href]) => <a key={href} href={href}>{title}</a>)}<Link href={signIn}>{signedIn ? 'Workspace settings' : 'Sign in'}</Link><Link href={start}>{signedIn ? 'Open workspace' : 'Get started'}<ArrowUpRight size={14} aria-hidden="true" /></Link>
      </div>
    </details>
  </nav></header>;
}
