import { permitted } from '@/lib/auth/permissions';
import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import type { Prisma } from '@/generated/prisma/client';
import { categories, designs, groups, isElement, sources, sorts, starter, type Card, type Gallery, type Template } from './library';
import { cleanFragment, layout, piece, libraryCategory } from './design';
import { ManagementError, text, id, integer, object, designContent } from './validation';
import { audit } from './campaigns';

function category(value: unknown) {
  const result = text(value,60);
  if (/[\r\n<>]/.test(result)) throw new ManagementError('Choose a valid template category');
  return result;
}

function choice<T extends string>(key:string, value:string|null, options:readonly T[]):T {
  if (value === null) return options[0];
  const option = options.find(item => item === value);
  if (!option) throw new ManagementError('Unknown '+key);
  return option;
}

const publicDesign = { id:true,name:true,category:true,subject:true,htmlBody:true,editorBlocks:true,revision:true };

export async function readTemplate(ctx:WorkspaceContext, key:string): Promise<Template> {
  const db = getDatabase();
  await requirePermission(ctx,'template:read',db);
  const preset = starter(key);
  if (preset) return preset;
  const item = await db.emailTemplate.findFirst({
    where:{ id:id(key),workspaceId:ctx.workspaceId,archivedAt:null }, select:publicDesign,
  });
  if (!item) throw new ManagementError('This template is no longer available');
  return item;
}

export async function templateGallery(ctx:WorkspaceContext, params:URLSearchParams):Promise<Gallery> {
  const db = getDatabase();
  const role = await requirePermission(ctx,'template:read',db);
  const workspaceId = ctx.workspaceId;
  const source = choice('collection',params.get('source'),sources);
  const sort = choice('sort',params.get('sort'),sorts);
  const search = text(params.get('q') ?? '',150,false);
  const group = params.get('category') ? category(params.get('category')) : '';
  const pageNumber = integer(Number(params.get('page') ?? 1),1,10000);
  const [marks,types] = await Promise.all([
    db.templateStar.findMany({where:{workspaceId,memberId:ctx.memberId},select:{key:true}}),
    db.emailTemplate.groupBy({by:['category'],where:{workspaceId,archivedAt:null},_count:{_all:true}}),
  ]);
  const favourites = new Set(marks.map(mark => mark.key));
  const mine = types.reduce((total,type) => total + type._count._all,0);
  const elements = types.filter(type => isElement(type.category)).reduce((total,type)=>total+type._count._all,0);
  const extra = new Set([...types.map(t => t.category),...designs.map(t => t.category),...(group ? [group] : [])]);
  const options = [...new Set([...categories,...extra])];
  const filter:Prisma.EmailTemplateWhereInput = {
    workspaceId, archivedAt:source === 'trash' ? {not:null} : null,
    ...(source === 'blocks' ? {category:{in:[...groups]}} : {}),
    ...(source === 'starred' ? {stars:{some:{workspaceId,memberId:ctx.memberId}}} : {}),
  };
  const searchTerm = search.replace(/[\\%_]/g,ch => '\\'+ch);
  const where:Prisma.EmailTemplateWhereInput = {
    AND:[filter,...(group ? [{category:group}] : [])],
    OR:['name','subject','category'].map(field => ({[field]:{contains:searchTerm,mode:'insensitive'}})),
  };
  const builtIn = ['all','starred','starters'].includes(source) ? designs.filter(t =>
    (!group || t.category === group) && (source !== 'starred' || favourites.has(t.id)) &&
    [t.name,t.subject,t.category].some(value => value.toLowerCase().includes(search.toLowerCase()))) : [];
  const total = builtIn.length + (source === 'starters' ? 0 : await db.emailTemplate.count({where}));
  const pages = Math.max(1,Math.ceil(total/12)), page = Math.min(pages,pageNumber);
  const offset = (page-1)*12;
  const direction = sort === 'oldest' || sort === 'name' ? 'asc' : 'desc';
  const alphabetical = sort === 'name' || sort === 'reverse';
  // Fetch only page candidates for merging with the small, deterministic starter set.
  const skip = Math.max(0,offset-builtIn.length);
  const saved = source === 'starters' ? [] : await db.emailTemplate.findMany({
    where,skip,take:12+builtIn.length,select:{...publicDesign,updatedAt:true,archivedAt:true},
    orderBy:[alphabetical ? {name:direction} : {updatedAt:direction},{id:'asc'}],
  });
  const cards:Card[] = [
    ...saved.map(({archivedAt,updatedAt,...item}) => ({...item,starter:false,archived:!!archivedAt,updatedAt:updatedAt.toISOString(),favourite:favourites.has(item.id)})),
    ...builtIn.map(item => ({...item,starter:true,archived:false,updatedAt:'',favourite:favourites.has(item.id)})),
  ];
  if (alphabetical) cards.sort((a,b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) * (direction === 'asc' ? 1 : -1) || a.id.localeCompare(b.id));
  if (sort === 'oldest') cards.sort((a,b) => a.updatedAt.localeCompare(b.updatedAt));
  const start = offset-skip;
  return {
    rows:cards.slice(start,start+12),total,page,pages,categories:options,
    mine,blocks:elements,favourites:favourites.size,starters:designs.length,
    editable:permitted(role,'template:write'), canExport:permitted(role,'resources:export'),
    canDelete:permitted(role,'template:delete'),
  };
}

export async function manageTemplate(ctx: WorkspaceContext, input: unknown) {
  const v = object(input), action = text(v.action,30);
  const workspaceId = ctx.workspaceId;
  return getDatabase().$transaction(async tx => {
    await requirePermission(ctx,'template:write',tx);
    const preset = action === 'star' || action === 'duplicate' ? starter(text(v.id,80)) : undefined;
    if (action === 'delete') await requirePermission(ctx, 'template:delete',tx);
    const recordId = v.id === undefined || preset ? undefined : id(v.id);
    if (recordId) {
      await tx.$queryRaw`SELECT "id" FROM "EmailTemplate" WHERE "workspaceId"=${workspaceId}::uuid AND "id"=${recordId}::uuid FOR UPDATE`;
    }
    const prior = recordId ? await tx.emailTemplate.findFirst({ where:{workspaceId,id:recordId} }) : null;
    if (recordId && !prior) throw new ManagementError('Template unavailable');
    if (action === 'star') {
      if (typeof v.favourite !== 'boolean' || (!prior && !preset) || prior?.archivedAt) throw new ManagementError('Invalid favourite');
      const key = (prior ?? preset)!.id;
      const scope = { workspaceId,memberId:ctx.memberId,key };
      if (v.favourite) await tx.templateStar.upsert({
        where:{workspaceId_memberId_key:scope},create:{...scope,templateId:prior?.id},update:{},
      });
      else await tx.templateStar.deleteMany({where:scope});
      return {id:key,favourite:v.favourite};
    }
    if (action === 'archive' || action === 'delete' || action === 'restore') {
      const restore = action === 'restore';
      if (!prior || v.confirm !== true || (!!prior.archivedAt !== restore)) throw new ManagementError('Check the selected template and confirm');
      const revision = v.revision === undefined && action === 'archive' ? prior.revision : integer(v.revision);
      const result = await tx.emailTemplate.updateMany({
        where:{workspaceId,id:prior.id,revision,archivedAt:prior.archivedAt},
        data:{archivedAt:restore ? null : new Date(),revision:{increment:1}},
      });
      if (!result.count) throw new ManagementError('This template changed. Refresh the library.');
      if (!restore) await tx.templateStar.deleteMany({where:{workspaceId,templateId:prior.id}});
      await audit(tx,ctx,restore ? 'template.restored' : 'template.archived','EmailTemplate',prior.id);
      return {id:prior.id};
    }
    if (action === 'rename') {
      if (!prior) throw new ManagementError('Template unavailable');
      const result = await tx.emailTemplate.updateMany({
        where:{workspaceId,id:prior.id,archivedAt:null,revision:integer(v.revision)},
        data:{name:text(v.name),category:category(v.category ?? prior.category),revision:{increment:1}},
      });
      if (!result.count) throw new ManagementError('Template changed. Reload before renaming.');
      await audit(tx,ctx,'template.renamed','EmailTemplate',prior.id);
      return {id:prior.id};
    }
    if (!['save','duplicate','from-campaign','import'].includes(action)) throw new ManagementError('Invalid template action');
    if (action !== 'save' && action !== 'duplicate' && recordId) throw new ManagementError('Unexpected template identifier');
    const copy = action === 'duplicate' ? prior ?? preset : undefined;
    if (action === 'duplicate' && (!copy || prior?.archivedAt)) throw new ManagementError('Template unavailable');
    const campaign = action === 'from-campaign' ? await tx.campaign.findFirst({
      where:{ workspaceId,id:id(v.campaignId) },select:{subject:true,htmlContent:true,editorBlocks:true},
    }) : null;
    if (action === 'from-campaign' && !campaign) throw new ManagementError('Campaign unavailable');
    const subject = text(copy?.subject ?? campaign?.subject ?? v.subject,300).replace(/[\r\n]/g,' ');
    const name = text(v.name ?? (copy ? copy.name.slice(0,180)+' (copy)' : undefined));
    const group = category(copy?.category ?? v.category ?? 'General');
    let state = copy?.editorBlocks ?? campaign?.editorBlocks ?? v.editorBlocks ?? [];
    let source = copy?.htmlBody ?? campaign?.htmlContent ?? v.htmlBody;
    if (action === 'import') {
      const fragment = cleanFragment(text(source,180000));
      if (!fragment || (!fragment.replace(/<style[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<[^>]*>/g,'').trim() && !/<img\b/i.test(fragment))) {
        throw new ManagementError('Choose an HTML email with visible text or images');
      }
      // An exported design already contains the reserved unsubscribe marker.
      const singleFooter = fragment.replace(/<a\b[^>]*href=["']#rf-unsubscribe["'][^>]*>[^<]*<\/a>/gi,'');
      state = [layout,{...piece('html','imported'),content:singleFooter,padding:0}];
      source = singleFooter;
    }
    const design = designContent(state,source,subject);
    if (group === libraryCategory && (!Array.isArray(design.blocks) || design.blocks.length !== 2 || (design.blocks[0] as {type?:string})?.type !== 'layout')) {
      throw new ManagementError('Save a single visual block in the reusable block category');
    }
    if (!design.html.trim()) throw new ManagementError('Enter email content');
    const data = { name,subject,category:group,htmlBody:design.html,editorBlocks:design.blocks };
    const changed = action === 'save' && prior ? await tx.emailTemplate.updateMany({
      where:{id:prior.id,workspaceId,archivedAt:null,revision:integer(v.revision)},
      data:{...data,revision:{increment:1}},
    }) : null;
    if (changed && changed.count !== 1) throw new ManagementError('Template changed. Reload before saving.');
    const template = prior && changed ? {id:prior.id} : await tx.emailTemplate.create({data:{...data,workspaceId}});
    await audit(tx,ctx,'template.'+action,'EmailTemplate',template.id);
    return template;
  });
}
