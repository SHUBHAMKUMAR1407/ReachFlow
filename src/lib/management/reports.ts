import { entitlement, feature } from '@/lib/billing/usage';
import { permitted } from '@/lib/auth/permissions';
import 'server-only';
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, requireWorkspaceMembership, type WorkspaceContext } from '@/lib/database/authorization';
import { ManagementError, csv, id } from './validation';
import { decodeAttribute } from '@/lib/tracking';
import { linkFingerprint } from '@/lib/database/events';
import type { Step } from './flow';
import { metricLabels, rateText, type Counts, type Filter, type Point, type Report, type LinkResult } from './report-model';

const day = 86400000;
const pageSize = 15;
const sql = Prisma.sql;
const fields = Object.keys(metricLabels) as (keyof Counts)[];
const blank = Object.fromEntries(fields.map(key=>[key,0])) as Counts;
const statuses = ['SENT','FAILED','UNCERTAIN','PENDING','RETRY','CLAIMED','SENDING','SUPPRESSED','BOUNCED','REJECTED','DELIVERED','COMPLAINED','UNSUBSCRIBED'];
const allowed = ['view','start','end','interval','scope','page','q','sort','order','status','id','compare','days'];
function validate(ok:unknown):asserts ok {
  if (!ok) throw new ManagementError('Check report filters and dates. Use a maximum of 366 UTC days.');
}
function utc(value:string) {
  const time = Date.parse(value+'T00:00:00Z');
  validate(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && time>=Date.UTC(2000,0,1) &&
    new Date(time).toISOString().startsWith(value));
  return time;
}

export function reportFilters(params:URLSearchParams,now=new Date()):Filter {
  for (const key of params.keys()) validate(allowed.includes(key) && params.getAll(key).length===1);
  const view=params.get('view')||'campaigns', interval=params.get('interval')||'day';
  const scope=params.get('scope')||'all', order=params.get('order')||'desc';
  const sort=params.get('sort')||(view==='delivery'?'date':view==='automation'?'enrolled':'sent');
  const status=params.get('status')||'', q=(params.get('q')||'').trim();
  const key=params.get('id')||'', compare=params.get('compare')||'';
  const page=Number(params.get('page')||1), days=params.get('days')||'30';
  validate(['7','30','90'].includes(days) && params.has('start')===params.has('end'));
  const today=now.toISOString().slice(0,10);
  const end=params.get('end')??today;
  const start=params.get('start')??new Date(utc(today)-(Number(days)-1)*day).toISOString().slice(0,10);
  validate(utc(start)<=utc(end) && utc(end)-utc(start)<366*day);
  validate(view==='campaigns'||view==='delivery'||view==='automation');
  validate(scope==='all'||scope==='campaigns'||scope==='automation');
  validate(interval==='day'||interval==='week'||interval==='month');
  validate(order==='asc'||order==='desc');
  validate(!params.has('page')||/^[1-9][0-9]{0,5}$/.test(params.get('page')!));
  validate(Number.isInteger(page) && page>=1 && page<=100000 && q.length<=100 && !/[\x00-\x1f]/.test(q));
  validate(!status || (view==='delivery' && statuses.includes(status)));
  validate((view==='delivery'?['date','name','status','attempts']:['name','sent','delivered','opened','clicked','replied','bounced','failed','rejected','unsubscribed','enrolled','completed','errors','cancelled','openRate','clickRate']).includes(sort));
  const ids=compare?compare.split(',').map(id):[];
  validate(ids.length<=5 && new Set(ids).size===ids.length && !(key && ids.length));
  return {view,start,end,interval,order,page,status,q,id:key?id(key):'',sort,scope,compare};
}

function buckets(filter:Filter,points:Point[]) {
  const rows=new Map(points.map(point=>[point.date,point]));
  const result:Point[]=[];
  const cursor=new Date(utc(filter.start));
  if (filter.interval==='week') cursor.setUTCDate(cursor.getUTCDate()-(cursor.getUTCDay()+6)%7);
  if (filter.interval==='month') cursor.setUTCDate(1);
  while (+cursor<=utc(filter.end)) {
    const date=cursor.toISOString().slice(0,10);
    result.push({...blank,date,...rows.get(date)});
    if (filter.interval==='month') cursor.setUTCMonth(cursor.getUTCMonth()+1);
    else cursor.setUTCDate(cursor.getUTCDate()+(filter.interval==='week'?7:1));
  }
  return result;
}

// Identifiers are fixed here. Bind all client values, including the interval and search.
function bucket(date:Prisma.Sql,interval:string) {
  return sql`to_char(date_trunc(${interval}::text,${date} AT TIME ZONE 'UTC'),'YYYY-MM-DD')`;
}
const observed = [
  ['delivered','DELIVERED'],['opened','OPENED'],['clicked','CLICKED'],['replied','REPLIED'],
  ['bounced','BOUNCED'],['rejected','REJECTED'],['unsubscribed','UNSUBSCRIBED'],['complained','COMPLAINED'],
] as const;
const column=(key:string)=>Prisma.raw('"'+key+'"');
const dates=Prisma.join(observed.map(([key,type])=>sql`min(e."occurredAt") filter(where e.type::text=${type}
  ${key==='delivered'||key==='rejected'?sql`AND e.provider='ses'`:Prisma.empty}) AS ${column(key)}`));
const conditions=Prisma.join(observed.map(([key])=>sql`(e.${column(key)} IS NOT NULL
  ${key==='opened'||key==='clicked'?sql`AND j.tracked`:Prisma.empty}
  ${['opened','clicked','replied','unsubscribed'].includes(key)?sql`AND j.sent`:Prisma.empty}) AS ${column(key)}`));
const jobTotals=sql`count(*) filter(where sent)::int sent,
  count(*) filter(where tracked)::int tracked, count(*) filter(where status='FAILED')::int failed,
  count(*) filter(where status='SUPPRESSED')::int suppressed, count(*) filter(where status='UNCERTAIN')::int uncertain,
  count(*) filter(where status in ('PENDING','CLAIMED','SENDING','RETRY'))::int pending,
  ${Prisma.join(observed.map(([key])=>sql`count(*) filter(where ${column(key)})::int AS ${column(key)}`))}`;
const runTotals=sql`count(*)::int enrolled,
  count(*) filter(where outcome='Completed')::int completed,
  count(*) filter(where outcome like 'FAILED%' OR outcome like 'UNCERTAIN%')::int errors,
  count(*) filter(where outcome='Cancelled')::int cancelled,
  count(*) filter(where outcome is null)::int active,
  count(*) filter(where outcome is not null and outcome not in ('Completed','Cancelled')
    and outcome not like 'FAILED%' and outcome not like 'UNCERTAIN%')::int stopped`;

function sortExpression(sort:string) {
  if(sort==='openRate' || sort==='clickRate') {
    return sql`${column(sort==='openRate'?'opened':'clicked')}::numeric/nullif(tracked,0)`;
  }
  return column(sort);
}

type RawReport = {
  summary:Report['summary']; trend:Point[]|null; activity:Point[]|null;
  rows:Report['rows']|null; deliveries:Report['deliveries']|null; total:number;
  mailSteps:(Counts & {key:string})[]|null;
  paths:{position:number;reached:number;yes:number;no:number}[]|null;
  links:{key:string;fingerprint:string|null;clicks:number}[]|null;
  unassigned:number; undated:number;
};

function reportQuery(workspace:string, filter:Filter, now:Date, download:boolean, privileged:boolean) {
  const start=new Date(utc(filter.start)), end=new Date(utc(filter.end)+day);
  const automation=filter.view==='automation', delivery=filter.view==='delivery';
  const scope=automation?'automation':filter.scope;
  const ids=filter.id?[filter.id]:filter.compare.split(',').filter(Boolean);
  const sort=sortExpression(filter.sort), direction=filter.order==='asc'?sql`ASC`:sql`DESC`;
  const limit=download?25001:pageSize;
  const offset=download?0:(filter.page-1)*pageSize;
  const search=filter.q?sql`AND (strpos(lower(c.name),lower(${filter.q}::text))>0
    ${delivery && privileged?sql`OR strpos(lower(r."normalizedEmail"),lower(${filter.q}::text))>0`:Prisma.empty})`:Prisma.empty;
  const sourceTime=sql`CASE WHEN j.status='SENT' THEN j."sentAt" ELSE j."updatedAt" END`;
  const group=sql`SELECT "campaignId" AS id,${jobTotals} FROM facts GROUP BY "campaignId"`;
  const activity=Prisma.join(observed.map(([key])=>sql`(e.${column(key)},${key}::text)`));
  // Collapse each signal to a single timestamp per job before ANY sum or join to runs.
  // The event cutoff is independent of the send window so late callbacks update their original cohort.
  return sql`
    WITH selected AS (
      SELECT c.id,c.name,c.status::text status,c.workflow,c."trackingEnabled" AS tracking,c."createdAt"
      FROM "Campaign" c WHERE c."workspaceId"=${workspace}::uuid
      ${scope==='all'?Prisma.empty:sql`AND c.workflow=${scope==='automation'}`}
      ${ids.length?sql`AND c.id IN (${Prisma.join(ids.map(key=>sql`${key}::uuid`))})`:Prisma.empty}
      ${delivery?Prisma.empty:search}
    ), jobs AS (
      SELECT j.id,j."workspaceId",j."campaignRecipientId",r."campaignId",j."stepKey",j."attemptCount" attempts,
        j.status::text status,c.name,${sourceTime} AS stamp,
        ${delivery && privileged?sql`r."normalizedEmail"`:sql`NULL::text`} AS email,
        j.status='SENT' AS sent,j.status='SENT' AND c.tracking AS tracked,
        CASE j."lastErrorCode"
          WHEN 'PREPARATION_FAILED' THEN 'Message preparation failed'
          WHEN 'DELIVERY_DISABLED' THEN 'Sender or delivery disabled'
          WHEN 'PROVIDER_OUTCOME_UNKNOWN' THEN 'Provider outcome unknown'
          WHEN 'RECIPIENT_SUPPRESSED' THEN 'Recipient suppressed'
          WHEN 'WORKSPACE_PAUSED' THEN 'Workspace sending suspended'
          WHEN 'ACCOUNT_LIMIT' THEN 'Sender quota reached'
          WHEN 'WORKSPACE_LIMIT' THEN 'Workspace quota reached'
          WHEN 'SES_RATE_LIMIT' THEN 'SES rate limit'
          WHEN 'SES_DAILY_LIMIT' THEN 'SES daily quota reached'
          WHEN 'SENDER_DISABLED' THEN 'Sender disconnected or suspended'
          WHEN 'SENDER_UNAVAILABLE' THEN 'Sender or verification unavailable'
          WHEN 'WORKFLOW_LIMIT' THEN 'Workflow sending limit'
          WHEN 'WORKFLOW_STOPPED' THEN 'Workflow stopped'
          WHEN 'CAMPAIGN_CANCELLED' THEN 'Campaign cancelled'
          WHEN 'SEND_LEASE_EXPIRED' THEN 'Send lease expired'
          WHEN 'CLAIM_LEASE_EXPIRED' THEN 'Claim expired'
          ELSE CASE WHEN j."lastErrorCode" IS NOT NULL THEN 'Other recorded error'
            WHEN j.status='FAILED' THEN 'Cause unavailable' ELSE '' END
        END AS error
      FROM "EmailJob" j
      JOIN "CampaignRecipient" r ON r."workspaceId"=j."workspaceId" AND r.id=j."campaignRecipientId"
      JOIN selected c ON c.id=r."campaignId"
      WHERE j."workspaceId"=${workspace}::uuid AND
        ((j.status='SENT' AND j."sentAt">=${start} AND j."sentAt"<${end} AND j."sentAt"<=${now}) OR
         (j.status<>'SENT' AND j."updatedAt">=${start} AND j."updatedAt"<${end} AND j."updatedAt"<=${now}))
      ${delivery?search:Prisma.empty}
    ), events AS (
      SELECT e."emailJobId",${dates},
        max(CASE WHEN e.type='BOUNCED' AND e.reason IN ('Permanent','Transient','Undetermined') THEN e.reason END) AS category
      FROM "EmailEvent" e INNER JOIN jobs j ON j.id=e."emailJobId" AND j."workspaceId"=e."workspaceId"
      WHERE e."workspaceId"=${workspace}::uuid AND e."occurredAt"<=${now}
        AND (e."campaignRecipientId" IS NULL OR e."campaignRecipientId"=j."campaignRecipientId")
      GROUP BY e."emailJobId"
    ), identified AS (
      SELECT j.*,${conditions}, e.category FROM jobs j LEFT JOIN events e ON e."emailJobId"=j.id
    ), facts AS (
      SELECT * FROM identified
      ${!filter.status?Prisma.empty:['BOUNCED','REJECTED','DELIVERED','COMPLAINED','UNSUBSCRIBED'].includes(filter.status)
        ?sql`WHERE ${column(filter.status.toLowerCase())}` : sql`WHERE status=${filter.status}`}
    ), executions AS (
      SELECT r.id,r."campaignId",r."consentAt",r.outcome,r.trail
      FROM "CampaignRecipient" r JOIN selected c ON c.id=r."campaignId" AND c.workflow
      WHERE r."workspaceId"=${workspace}::uuid AND r."consentAt">=${start} AND r."consentAt"<${end} AND r."consentAt"<=${now}
      ${delivery?sql`AND EXISTS(SELECT 1 FROM facts f WHERE f."campaignRecipientId"=r.id)`:Prisma.empty}
    ), grouped AS (${group}),
    participants AS (SELECT "campaignId" AS id,${runTotals} FROM executions GROUP BY "campaignId"),
    comparison AS (
      SELECT c.id,c.name,c.workflow,c.status,c.tracking,
        ${Prisma.join(fields.map(k=>sql`coalesce(${Prisma.raw(['enrolled','completed','errors','cancelled','active','stopped'].includes(k)?'p':'g')}.${column(k)},0) AS ${column(k)}`))}
      FROM selected c LEFT JOIN grouped g ON g.id=c.id LEFT JOIN participants p ON p.id=c.id
      WHERE g.id IS NOT NULL OR p.id IS NOT NULL OR
        (c."createdAt">=${start} AND c."createdAt"<${end} AND c."createdAt"<=${now}) OR ${!!ids.length}
    ), totals AS (
      SELECT * FROM (SELECT ${jobTotals} FROM facts) mail
        CROSS JOIN (SELECT ${runTotals} FROM executions) runs
        CROSS JOIN (SELECT count(*) filter(where NOT workflow)::int campaigns,
          count(*) filter(where workflow)::int workflows FROM comparison) sizes
        CROSS JOIN (SELECT count(*) filter(where NOT workflow)::int "totalCampaigns",
          count(*) filter(where workflow)::int "totalWorkflows" FROM "Campaign" WHERE "workspaceId"=${workspace}::uuid) inventory
    ), trend AS (
      SELECT ${bucket(sql`stamp`,filter.interval)} date,${jobTotals} FROM facts GROUP BY 1
    ), run_dates AS (
      SELECT ${bucket(sql`"consentAt"`,filter.interval)} date,${runTotals} FROM executions GROUP BY 1
    ), activity AS (
      SELECT ${bucket(sql`t.observed`,filter.interval)} date,
        ${Prisma.join(observed.map(([key])=>sql`count(*) filter(where t.kind=${key})::int AS ${column(key)}`))}
      FROM facts f JOIN events e ON e."emailJobId"=f.id
      CROSS JOIN LATERAL (VALUES ${activity}) AS t(observed,kind)
      WHERE t.observed>=${start} AND t.observed<${end}
        AND CASE t.kind ${Prisma.join(observed.map(([key])=>sql`WHEN ${key} THEN f.${column(key)}`),' ')} END
      GROUP BY 1
    ), page_rows AS (
      ${delivery?sql`SELECT id,name,email,"stepKey" AS step,to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') date,
        status,attempts,delivered,bounced,rejected,complained,replied,unsubscribed,
        CASE WHEN tracked THEN opened END opened, CASE WHEN tracked THEN clicked END clicked,
        CASE WHEN bounced THEN coalesce(category,'Unclassified')||' bounce' WHEN rejected THEN 'SES rejection' ELSE error END reason
        FROM facts`:sql`SELECT * FROM comparison`}
      ORDER BY ${sort} ${direction} NULLS LAST,id ASC LIMIT ${limit} OFFSET ${offset}
    )
    SELECT (SELECT to_jsonb(totals) FROM totals) AS summary,
      (SELECT jsonb_agg(coalesce(to_jsonb(t),'{}'::jsonb)||coalesce(to_jsonb(r),'{}'::jsonb)) FROM trend t FULL JOIN run_dates r USING(date)) trend,
      (SELECT jsonb_agg(a) FROM activity a) activity,
      (SELECT count(*)::int FROM ${delivery?sql`facts`:sql`comparison`}) total,
      (SELECT jsonb_agg(to_jsonb(p) ${delivery?sql`- 'id'`:Prisma.empty}) FROM page_rows p) AS ${column(delivery?'deliveries':'rows')},
      (SELECT count(*)::int FROM "EmailEvent" WHERE "workspaceId"=${workspace}::uuid AND "emailJobId" IS NULL
        AND type='UNSUBSCRIBED' AND "occurredAt">=${start} AND "occurredAt"<${end} AND "occurredAt"<=${now}) unassigned,
      (SELECT count(*)::int FROM "EmailJob" j JOIN "CampaignRecipient" r ON r.id=j."campaignRecipientId" AND r."workspaceId"=j."workspaceId"
        JOIN selected c ON c.id=r."campaignId" WHERE j."workspaceId"=${workspace}::uuid AND j.status='SENT' AND j."sentAt" IS NULL) undated
    ${filter.id?sql`,
      (SELECT jsonb_agg(b) FROM (SELECT "stepKey" AS key,${jobTotals} FROM facts GROUP BY 1) b) AS "mailSteps",
      (SELECT jsonb_agg(v) FROM (
        SELECT split_part(entry,' - ',2)::int AS position,count(distinct x.id)::int reached,
          count(distinct x.id) filter(where split_part(entry,' - ',4)='Yes')::int yes,
          count(distinct x.id) filter(where split_part(entry,' - ',4)='No')::int no
        FROM executions x CROSS JOIN LATERAL unnest(x.trail) AS entry
        WHERE split_part(entry,' - ',2) ~ '^[0-9]{1,2}$' GROUP BY 1
      ) v) AS paths,
      (SELECT jsonb_agg(l) FROM (
        SELECT f."stepKey" AS key, CASE WHEN e.target ~ '^link:[0-9a-f]{64}$' THEN e.target END AS fingerprint,
          count(DISTINCT f.id)::int AS clicks
        FROM facts f JOIN "EmailEvent" e ON e."emailJobId"=f.id AND e."workspaceId"=f."workspaceId"
        WHERE f.clicked AND e.type='CLICKED' AND e."occurredAt"<=${now}
          AND (e."campaignRecipientId" IS NULL OR e."campaignRecipientId"=f."campaignRecipientId")
        GROUP BY 1,2 ORDER BY clicks DESC,1,2 LIMIT 101
      ) l) AS links`:Prisma.empty}`;
}

function mapLinks(raw:RawReport['links'],bodies:Map<string,string>,campaignId:string) {
  const labels = new Map<string,string>();
  for (const [key,html] of bodies) {
    let position=0;
    for (const anchor of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1/gi)) {
      const url=decodeAttribute(anchor[2]);
      if (!/^https?:\/\//i.test(url) || url.includes('/api/trk/')) continue;
      const fingerprint=linkFingerprint(campaignId,key,url);
      position++;
      if (!labels.has(fingerprint)) labels.set(fingerprint,'Link '+position);
    }
  }
  const results:LinkResult[]=[];
  for (const item of raw||[]) {
    const label=labels.get(item.fingerprint||'');
    if(label) results.push({label,step:item.key,clicks:item.clicks});
  }
  return results;
}

export async function getReport(ctx:WorkspaceContext, params:URLSearchParams,download=false,db:PrismaClient=getDatabase(),now=new Date()):Promise<Report> {
  const filters=reportFilters(params,now);
  return db.$transaction(async tx=>{
    // Apply the same UTC boundary to driver-bound dates and PostgreSQL time buckets.
    await tx.$executeRaw(Prisma.sql`SET LOCAL TIME ZONE 'UTC'`);
    await requirePermission(ctx,'analytics:read',tx);
    const live=await requireWorkspaceMembership(ctx.userId,ctx.workspaceId,'analytics:read',tx);
    const privileged=permitted(live.role,'delivery:read');
    if (download) { await requirePermission(ctx,'reports:export',tx); await feature(tx,ctx.workspaceId,'reports'); }
    if (filters.view==='delivery') await requirePermission(ctx,'delivery:read',tx);
    const workspaceId=ctx.workspaceId;
    const keys=filters.id?[filters.id]:filters.compare.split(',').filter(Boolean);
    const scope=filters.view==='automation'?'automation':filters.scope;
    const selected=keys.length?await tx.campaign.findMany({where:{workspaceId,id:{in:keys},
      ...(scope==='all'?{}:{workflow:scope==='automation'})},
      select:{id:true,name:true,workflow:true,steps:true}}):[];
    if (keys.length!==selected.length) throw new ManagementError('Report selection unavailable');
    const [data]=await tx.$queryRaw<RawReport[]>(reportQuery(workspaceId,filters,now,download,privileged));
    if (download && data.total>25000) throw new ManagementError('More than 25,000 rows. Narrow the report filters.');
    const details=filters.id?selected[0]:null;
    const steps=(details?.workflow ? details.steps as Step[]:[]).map((step,index)=>{
      const position=index+1;
      const answers=data.paths?.find(row=>row.position===position);
      const jobs=data.mailSteps?.find(row=>row.key==='flow-'+position);
      return {...blank,...jobs,position,kind:step.kind,reached:answers?.reached??0,yes:answers?.yes??0,no:answers?.no??0,
        label:step.kind==='email'?step.name:step.kind==='delay'?step.minutes+' min':step.test};
    });
    let links:LinkResult[]=[];
    if(details && data.links?.length) {
      const campaign=await tx.campaign.findUniqueOrThrow({where:{workspaceId_id:{workspaceId,id:details.id}},
        select:{htmlContent:true,followUpRules:{select:{stepKey:true,htmlBody:true}}}});
      const bodies=new Map([['initial',campaign.htmlContent]]);
      for(const rule of campaign.followUpRules) bodies.set(rule.stepKey,rule.htmlBody||'');
      links=mapLinks(data.links,bodies,details.id);
    }
    return {
      filters,summary:data.summary,trend:buckets(filters,data.trend||[]),activity:buckets(filters,data.activity||[]),
      rows:data.rows||[],deliveries:data.deliveries||[],total:data.total,perPage:pageSize,name:details?.name||'',
      steps,links,privileged,canExport:permitted(live.role,'reports:export') && (await entitlement(tx,workspaceId)).features.reports,generatedAt:now.toISOString(),unassigned:data.unassigned,undated:data.undated,
    };
  },{isolationLevel:'RepeatableRead',timeout:30000});
}

const deliveryFields = ['name','email','step','date','status','attempts','reason','delivered','bounced','rejected','opened','clicked','replied','unsubscribed','complained'] as const;
export async function reportCsv(ctx:WorkspaceContext,params:URLSearchParams) {
  const data=await getReport(ctx,params,true);
  const {filters,rows,deliveries,steps}=data;
  const rates=['opened','clicked','replied','unsubscribed','complained'] as const;
  const header=['From UTC','Through UTC','As of UTC'];
  const scope=[filters.start,filters.end,data.generatedAt];
  if(filters.view==='delivery') return csv([
    [...header,...deliveryFields],
    ...deliveries.map(row=>[...scope,...deliveryFields.map(k=>row[k]??'N/A')]),
  ]);
  return csv([
    [...header,'Name','Type','Status',...fields.map(key=>metricLabels[key]),'Open rate (estimate)','Click rate (estimate)','Reply rate','Unsubscribe rate','Complaint rate'],
    ...rows.map(row=>[...scope,row.name,row.workflow?'Workflow':'Campaign',row.status,...fields.map(k=>row[k]),...rates.map(k=>rateText(row,k))]),
    ...(steps.length?[[],['Step','Action','Name','Reached','Yes','No',...fields.map(key=>metricLabels[key])],
      ...steps.map(step=>[step.position,step.kind,step.label,step.reached,step.yes,step.no,...fields.map(key=>step[key])])]:[]),
  ]);
}
