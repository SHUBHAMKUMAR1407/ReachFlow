import { publicConfig } from '@/data/api';
import { Navigation } from '@/components/landing/Navigation';
import { Hero } from '@/components/landing/Hero';
import { DashboardPreview } from '@/components/landing/DashboardPreview';
import { Features } from '@/components/landing/Features';
import { Workflow } from '@/components/landing/Workflow';
import { Integrations } from '@/components/landing/Integrations';
import { Security } from '@/components/landing/Security';
import { FAQ } from '@/components/landing/FAQ';
import { ClosingCTA, Footer } from '@/components/landing/Closing';

export const dynamic = 'force-dynamic';
export default async function LandingPage() {
  let userMode = false;
  try { userMode = (await publicConfig()).mode === 'users'; } catch { /* Public content needs no auth configuration. */ }
  const startHref = userMode ? '/register' : '/app';
  return <div className="rf-landing"><a href="#landing-main" className="rf-site-skip">Skip to content</a><Navigation userMode={userMode} /><main id="landing-main" tabIndex={-1}><Hero startHref={startHref} /><DashboardPreview /><Features /><Workflow /><Integrations /><Security /><FAQ /><ClosingCTA startHref={startHref} /></main><Footer userMode={userMode} /></div>;
}
