import { WizardController } from '@/components/wizard/WizardController';
import { Send, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { getAuthMode } from '@/lib/auth/mode';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-8 lg:px-12">
      <a href="#campaign" className="sr-only focus:not-sr-only">Skip to campaign</a>
      <header className="flex items-center justify-between gap-4 border-b pb-5">
        <Link href="/" aria-label="ReachFlow home" className="flex items-center gap-3 text-xl font-semibold tracking-tight">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Send className="size-5" aria-hidden="true" /></span>
          <span>Reach<span className="text-primary">Flow</span></span>
        </Link>
        {getAuthMode() === 'users' ? <Link href="/settings" className="text-sm text-primary hover:underline">Workspace &amp; settings</Link> : <span className="text-xs text-muted-foreground sm:text-sm">Your outreach workspace</span>}
      </header>
      <section className="mx-auto max-w-4xl py-10 sm:py-14">
        <p className="mb-4 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary"><Sparkles className="size-4" aria-hidden="true" />Make every connection count</p>
        <h1 className="text-4xl font-semibold leading-[1.12] tracking-[-0.045em] sm:text-5xl lg:text-6xl">Smarter Outreach.<br /><span className="text-primary">Meaningful Connections.</span></h1>
        <p className="mt-5 max-w-lg leading-relaxed text-muted-foreground">Connect your inbox, craft something personal, and bring your next campaign to life. One simple step at a time.</p>
      </section>
      <section id="campaign" aria-label="Create an email campaign"><WizardController /></section>
      <footer className="mx-auto mt-10 max-w-4xl border-t py-6 text-xs text-muted-foreground">ReachFlow &middot; Smarter Outreach. Meaningful Connections.</footer>
    </main>
  );
}
