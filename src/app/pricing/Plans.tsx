'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check, Minus, Send, Rocket, Layers3, Building2, Sprout } from 'lucide-react';
import { cycles, labels, limits, features, usd, type Plan, type Cycle } from '@/lib/billing/catalog';
import './pricing.css';

const icons=[Sprout,Send,Layers3,Rocket,Building2];

export function Plans({plans,users=true,initial='monthly',choose}:{plans:Plan[];users?:boolean;initial?:Cycle;choose?:(plan:Plan,cycle:Cycle)=>React.ReactNode}){
  const [cycle,setCycle]=useState<Cycle>(initial);
  const annual=cycle==='annual';
  return <div className="rf-plans">
    <div className="rf-period" role="group" aria-label="Billing period">
      {cycles.map(period=><button type="button" key={period} aria-pressed={cycle===period} onClick={()=>setCycle(period)}>{period==='annual'?'Annual':'Monthly'}</button>)}
    </div>
    <div className="rf-tier-grid">
      {plans.map((plan,i)=>{
        const Icon=icons[i];
        const price=plan[cycle];
        return <article key={plan.key} className={i===2?'rf-spotlight':''}>
          <div className="rf-tier-icon"><Icon size={19}/>{i===2 && <small>Recommended</small>}</div>
          <h2>{plan.name}</h2><p>{plan.summary}</p>
          <div className="rf-price"><b>{usd(annual?Math.round(price/12):price)}</b> / mo</div>
          <span>{price ? annual?usd(price)+' billed yearly':'Billed monthly':'No card required'}</span>
          {choose ? choose(plan,cycle) : <Link onClick={()=>{
            if (users && i!==0) {
              try { sessionStorage.setItem('billing-choice',JSON.stringify({plan:plan.key,cycle,until:Date.now()+1800000})); }
              catch { /* The destination still carries the selection. */ }
            }
          }} href={!users?'/app':i===0?'/register':'/app/billing?plan='+plan.key+'&cycle='+cycle}>
            {i===0?'Get started':'Choose '+plan.name}<ArrowUpRight size={15}/></Link>}
          <ul>{(['emails','contacts','members','workspaces'] as const).map(key=><li key={key}><Check size={14}/>{plan.limits[key].toLocaleString('en-US')} {({emails:'emails / mo',contacts:'active contacts',members:'team seats',workspaces:'workspaces'})[key]}</li>)}</ul>
          {!!price && !!plan.trial && <span>First trial · {plan.trial} days</span>}
        </article>;
      })}
    </div>
    <details open={!choose}><summary>Compare plans</summary>
      <div className="rf-compare" role="region" aria-label="Plan comparison" tabIndex={0}><table>
        <thead><tr><th scope="col">Included</th>{plans.map(p=><th scope="col" key={p.key}>{p.name}</th>)}</tr></thead>
        <tbody>{limits.map(k=><tr key={k}><th scope="row">{labels[k]}</th>{plans.map(p=><td key={p.key}>{p.limits[k].toLocaleString('en-US')}</td>)}</tr>)}
        {features.map(k=><tr key={k}><th scope="row">{labels[k]}</th>{plans.map(p=><td key={p.key}>{p.features[k]?<Check aria-label="Included" size={17}/>:<Minus aria-label="Unavailable" size={15}/>}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  </div>;
}
