export const tiers = ['FREE','STARTER','PROFESSIONAL','BUSINESS','ENTERPRISE'] as const;
export type Tier = typeof tiers[number];
export const cycles = ['monthly','annual'] as const;
export type Cycle = typeof cycles[number];
export const limits = ['emails','contacts','imports','members','workspaces'] as const;
export const features = ['workflows','reports','history'] as const;
export const labels = {
  emails:'Emails this month', contacts:'Active contacts', imports:'New contacts this month',
  members:'Team seats', workspaces:'Owned workspaces', workflows:'Automated workflows',
  reports:'Analytics CSV', history:'Monthly usage history',
};
export type Plan = { key:Tier; name:string; summary:string; monthly:number; annual:number; trial:number;
  limits:Record<typeof limits[number],number>; features:Record<typeof features[number],boolean> };

function plan(key:Tier,summary:string,monthly:number,annual:number,trial:number,emails:number,contacts:number,members:number,workspaces:number):Plan {
  return { key, name:key.slice(0,1)+key.slice(1).toLowerCase(), summary, monthly, annual, trial,
    limits:{emails,contacts,imports:contacts,members,workspaces}, features:{workflows:true,reports:true,history:key!=='FREE'} };
}

// Amounts are USD cents for the entire interval. Defaults preserve existing workflow and report access.
export const defaults: Plan[] = [
  plan('FREE','Explore your first audience',0,0,0,1000,500,3,2),
  plan('STARTER','Build a steady sending routine',1900,19000,7,10000,2500,5,3),
  plan('PROFESSIONAL','Grow across multiple audiences',4900,49000,14,50000,15000,12,5),
  plan('BUSINESS','Coordinate several teams',11900,119000,14,200000,50000,40,10),
  plan('ENTERPRISE','Run a multi-brand operation',29900,299000,0,1000000,250000,150,50),
];
export const usd = (cents:number) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:cents%100 ? 2 : 0}).format(cents/100);
export class PlanError extends Error {}

export function parsePlan(raw:unknown):Plan {
  const input = raw as Plan;
  const base = defaults.find(item=>item.key===input?.key);
  if (!base || !input.limits || !input.features) throw new PlanError('Unknown plan');
  function amount(n:number, min=1, max=100000000) {
    if (!Number.isSafeInteger(n) || n<min || n>max) throw new PlanError('Invalid price, trial or allowance');
    return n;
  }
  const free = base.key==='FREE';
  const result = {...base, monthly:amount(input.monthly,free?0:50,free?0:99999999),
    annual:amount(input.annual,free?0:50,free?0:99999999), trial:amount(input.trial,0,free?0:90),
    limits:{...base.limits},features:{...base.features}};
  for (const k of limits) result.limits[k] = amount(input.limits[k]);
  for (const k of features) {
    if (typeof input.features[k] !== 'boolean') throw new PlanError('Invalid feature');
    result.features[k] = input.features[k];
  }
  return result;
}
