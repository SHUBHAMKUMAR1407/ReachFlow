import { publicConfig, readPage } from '@/data/api';
import Link from 'next/link';
import { AuthWordmark } from '@/components/auth/AuthShell';
import { defaults } from '@/lib/billing/catalog';
import { Plans } from './Plans';

export const dynamic='force-dynamic';
export const metadata = {title:'Plans and pricing | ReachFlow'};

export default async function Pricing() {
  const users=(await publicConfig()).mode==='users';
  const plans=users ? await readPage('plans') : defaults;
  return <main className="rf-pricing">
    <header><AuthWordmark/><nav aria-label="Pricing"><Link href="/">Overview</Link>
      <Link href={users?'/login':'/app'}>{users?'Sign in':'Open dashboard'}</Link></nav></header>
    <section className="rf-price-intro">
      <span>Plans &amp; pricing</span>
      <h1>Room for every audience.</h1>
      <p>Choose your monthly sending volume and team size. Every plan includes the visual email builder.</p>
    </section>
    <Plans plans={plans} users={users}/>
    <footer>Prices in USD per workspace. Allowances reset monthly in UTC. Checkout runs in Stripe test mode.</footer>
  </main>;
}
