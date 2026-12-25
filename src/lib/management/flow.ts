export type Step =
  | { kind:'email'; key:string; name:string; revision:number; subject:string }
  | { kind:'delay'; minutes:number }
  | { kind:'branch'; test:'clicked'|'opened'|'company'|'tag'; tag:string; skip:number };

export type Plan = {
  id?:string; revision?:number; name:string; steps:Step[]; emailAccountId:string;
  contactIds:string[]; start:string; timeZone:string; dailyLimit:number;
};

export function localMinute(date:Date, timeZone:string) {
  const parts = new Intl.DateTimeFormat('en-GB',{ timeZone, hourCycle:'h23', year:'numeric',
    month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }).formatToParts(date);
  const part = (key:string) => parts.find(item=>item.type===key)?.value;
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

// Try offsets on both sides of a clock change. Ambiguous or nonexistent times require another choice.
export function resolveStart(local:string, zone:string) {
  const base = Date.parse(local+'Z');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) || !Number.isFinite(base)) return null;
  const matches = new Set<number>();
  for (const delta of [-86400000,0,86400000]) {
    const probe = base + delta;
    const instant = base + probe - Date.parse(localMinute(new Date(probe),zone)+'Z');
    if (localMinute(new Date(instant),zone)===local) matches.add(instant);
  }
  return matches.size===1 ? new Date([...matches][0]) : null;
}
