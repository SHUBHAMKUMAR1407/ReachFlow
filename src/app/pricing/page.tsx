import Link from 'next/link';
import { AuthWordmark } from '@/components/auth/AuthShell';
import { getAuthMode } from '@/lib/auth/mode';
import { getDatabase } from '@/lib/database/client';
import { catalog } from '@/lib/billing/usage';
import { defaults } from '@/lib/billing/catalog';
import { Plans } from './Plans';

export const dynamic='force-dynamic';
export const metadata = {title:'Plans and pricing | ReachFlow'};

export default async function Pricing() {
  const users=getAuthMode()==='users';
  const plans=users ? await catalog(getDatabase()) : defaults;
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
