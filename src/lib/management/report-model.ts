export const metricLabels = {
  sent:'Sent', delivered:'SES delivered', failed:'Failed', bounced:'Bounced', rejected:'Rejected',
  uncertain:'Uncertain', suppressed:'Suppressed', pending:'In progress', tracked:'Tracked sends',
  opened:'Unique opens', clicked:'Unique clicks', replied:'Replies', unsubscribed:'Unsubscribes', complained:'Complaints',
  enrolled:'Enrolled', completed:'Completed', errors:'Failed runs', cancelled:'Cancelled', stopped:'Stopped', active:'Active runs',
} as const;
export type Metric = keyof typeof metricLabels;
export type Counts = Record<Metric,number>;
export const signals = ['opened','clicked','replied','unsubscribed','complained'] as const;
export type Signal = typeof signals[number];
export type Summary = Counts & Record<Signal,number> & {
  campaigns:number; workflows:number; totalCampaigns:number; totalWorkflows:number;
};
export type Point = Counts & {date:string};
export type Comparison = Counts & {id:string;name:string;status:string;workflow:boolean;tracking:boolean};
export type Delivery = {
  name:string; email:string; step:string; date:string; status:string; reason:string;
  delivered:boolean; bounced:boolean; rejected:boolean; opened:boolean|null; clicked:boolean|null;
  replied:boolean; unsubscribed:boolean; complained:boolean; attempts:number;
};
export type StepResult = Counts & {position:number;label:string;kind:string;reached:number;yes:number;no:number};
export type LinkResult = { label:string; clicks:number; step:string };
export type Filter = {
  view:'campaigns'|'automation'|'delivery'; interval:'day'|'week'|'month';
  start:string; end:string; sort:string; order:'asc'|'desc'; page:number;
  q:string; id:string; compare:string; status:string; scope:'all'|'campaigns'|'automation';
};
export type Report = {
  filters: Filter; summary: Summary; trend:Point[]; activity:Point[];
  rows:Comparison[]; deliveries:Delivery[]; total:number; perPage:number;
  steps:StepResult[]; links:LinkResult[]; name:string; privileged:boolean; canExport?:boolean;
  generatedAt:string; unassigned:number; undated:number;
};
export function rate(counts:Counts,key:Signal) {
  const n=key==='clicked'||key==='opened'?counts.tracked:counts.sent;
  return n?Math.round(counts[key]/n*10000)/100:null;
}
export function rateText(counts:Counts,key:Signal) {
  const value=rate(counts,key);
  return value===null?'N/A':value+'%';
}
export function reportUrl(f:Filter,patch:Partial<Filter>={},exportCsv=false) {
  const query=new URLSearchParams();
  for (const [k,v] of Object.entries({...f,...patch})) if(v) query.set(k,String(v));
  return (exportCsv?'/api/manage/analytics?':'/app/analytics?')+query;
}
