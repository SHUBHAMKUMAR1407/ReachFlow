'use client';
import Link from 'next/link';
import { useState, useEffect, useRef } from 'react';
import {
  Archive, ArrowRight, ChevronLeft, ChevronRight, Copy, Download, Ellipsis, Eye, FilePenLine, FileUp,
  Layers, LayoutGrid, Library, LoaderCircle, PencilLine, Plus, RotateCcw, Search, Sparkles, Star, Trash2, X,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Card, Gallery, Source, Sort } from '@/lib/management/library';
import { exportTemplate, Thumbnail } from './TemplatePreview';
import type { Choice, Mutate } from './TemplateDialog';
import './templates.css';

type Filters = { q:string; source:Source; sort:Sort; page:number; category:string };
const all:Filters = {q:'',source:'all',sort:'recent',page:1,category:''};
type Props = {
  data?: Gallery;
  filters?: Filters;
  refresh?:number;
  onOpen?:(choice:Choice)=>void;
  onUse?:(card:Card)=>void;
  star?:Mutate;
  notice?:string;
  error?:string;
  busy?:boolean;
};

function Options({ item, open, canDelete }: { item:Card; open:(action:Choice)=>void; canDelete:boolean }) {
  const [show,setShow] = useState(false);
  const choose = (task:Choice['task']) => { setShow(false); open({task,item}); };
  return <Popover open={show} onOpenChange={setShow}>
    <PopoverTrigger asChild><button type="button" className="rft-icon" aria-label={'More actions for '+item.name}><Ellipsis/></button></PopoverTrigger>
    <PopoverContent align="end" className="rft rft-menu">
      {!item.archived && <Link href={'/app/campaigns/new?template='+item.id}><ArrowRight/>Use in campaign</Link>}
      {!item.starter && !item.archived && <button type="button" onClick={()=>choose('rename')}><PencilLine/>Rename or move</button>}
      {!item.archived && <button type="button" onClick={()=>choose('duplicate')}><Copy/>Duplicate</button>}
      <button type="button" onClick={()=>{exportTemplate(item);setShow(false);}}><Download/>Export HTML</button>
      {!item.starter && (item.archived ?
        <button type="button" onClick={()=>choose('restore')}><RotateCcw/>Restore</button> :
        canDelete ? <button type="button" className="rft-destructive" onClick={()=>choose('delete')}><Trash2/>Delete</button> :
          <button type="button" onClick={()=>choose('archive')}><Archive/>Archive</button>)}
    </PopoverContent>
  </Popover>;
}

export function TemplateBrowser({ data,filters=all,refresh=0,onOpen,onUse,star,notice,error,busy }:Props) {
  const [params,setParams] = useState(filters);
  const [result,setResult] = useState(data);
  const [pending,setPending] = useState(!data);
  const [failure,setFailure] = useState(''), [retry,setRetry] = useState(0);
  const initial = useRef(!!data);
  useEffect(()=>{
    if (initial.current && params === filters && !refresh && !retry) return;
    initial.current = false;
    const controller = new AbortController();
    const timer = setTimeout(async ()=>{
      setPending(true);
      setFailure('');
      const url = new URLSearchParams({...params,page:String(params.page),library:'true'});
      try {
        const response = await fetch('/api/manage/templates?'+url,{signal:controller.signal,cache:'no-store'});
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || 'Could not load the library');
        if (!controller.signal.aborted) setResult(value);
      } catch (caught) {
        if (!controller.signal.aborted) setFailure(caught instanceof Error ? caught.message : 'Could not load templates');
      } finally { if (!controller.signal.aborted) setPending(false); }
    },params.q ? 240 : 0);
    return () => {clearTimeout(timer);controller.abort();};
  },[refresh,retry,params,filters]);
  function change(update:Partial<Filters>) {
    setParams(current=>({...current,page:1,...update}));
    setPending(true);
  }
  const tabs = [
    {id:'all',title:'All templates',icon:LayoutGrid},
    {id:'mine',title:'Workspace',icon:Library,count:result?.mine},
    {id:'starred',title:'Favourites',icon:Star,count:result?.favourites},
    {id:'starters',title:'Starters',icon:Sparkles,count:result?.starters},
    {id:'blocks',title:'Saved elements',icon:Layers,count:result?.blocks},
    ...(!onUse ? [{id:'trash',title:'Trash',icon:Trash2}] : []),
  ] as const;
  const editable = result?.editable && !!onOpen;
  const count = result?.total ?? 0;
  return <div className="rft rft-browser">
    {!onUse && <div className="rft-row rft-heading">
      <div><h1>Email templates</h1><p>Design an email, save a copy or start from a layout below.</p></div>
      {editable && <div className="rft-tools">
        <button type="button" onClick={()=>onOpen({task:'import'})}><FileUp/>Import HTML</button>
        <button type="button" className="rft-primary" onClick={()=>onOpen({task:'new'})}><Plus/>New template</button>
      </div>}
    </div>}
    <nav className="rft-tabs" aria-label="Template collections">
      {tabs.map(tab=><button type="button" key={tab.id} aria-pressed={params.source===tab.id}
        onClick={()=>change({source:tab.id as Source,category:''})}><tab.icon/>{tab.title}
        {'count' in tab && tab.count !== undefined && <span>{tab.count}</span>}
      </button>)}
    </nav>
    <div className="rft-controls">
      <label className="rft-search"><Search/><input type="search" aria-label="Search templates" maxLength={150} value={params.q}
        onChange={e=>change({q:e.target.value})} placeholder="Search names, subjects or categories" /></label>
      <select aria-label="Filter by category" value={params.category} onChange={e=>change({category:e.target.value})}>
        <option value="">All categories</option>
        {result?.categories.map(category=><option key={category}>{category}</option>)}
      </select>
      <select aria-label="Sort templates" value={params.sort} onChange={e=>change({sort:e.target.value as Sort})}>
        <option value="recent">Recently updated</option><option value="oldest">Oldest first</option>
        <option value="name">Name A–Z</option><option value="reverse">Name Z–A</option>
      </select>
      {result?.canExport && !onUse && <a className="rft-csv" title="Export up to 25 workspace records matching the search and category" href={'/api/manage/templates?export=csv&order=desc&q='+encodeURIComponent(params.q)+'&category='+encodeURIComponent(params.category)+(params.source==='trash' ? '&archived=true' : '')}>
        <Download/>Workspace CSV
      </a>}
    </div>
    <div className="rft-row rft-count" role="status">
      <span>{pending ? <><LoaderCircle className="rft-spin"/>Loading templates…</> : count+' '+(count===1 ? 'result' : 'results')}</span>
      {notice && <strong>{notice}</strong>}
      {(params.q || params.category || params.source!=='all') && <button type="button" onClick={()=>change(all)}><X/>Clear filters</button>}
    </div>
    {(error || failure) && <p role="alert" className="rft-error">{error || failure}
      {failure && <button type="button" onClick={()=>setRetry(n=>n+1)}>Try again</button>}</p>}
    <section className="rft-gallery" aria-busy={pending} inert={pending && !!result} aria-label="Template gallery">
      {pending && !result && Array.from({length:6},(_,i)=><div key={i} className="rft-skeleton"/>)}
      {!failure && result?.rows.map(item=>{
        const preview = () => onOpen ? onOpen({task:'preview',item}) : onUse?.(item);
        const use = () => onUse ? onUse(item) : onOpen?.({task:'edit',item});
        return <article className="rft-card" key={item.id}>
          <div className="rft-window">
            <button className="rft-cover" aria-label={(onUse ? 'Choose ' : 'Preview ')+item.name} type="button" onClick={preview}>
              <Thumbnail item={item}/>
              <span className="rft-zoom"><Eye/>{onUse ? 'Select design' : 'Preview'}</span>
            </button>
            {editable && star && !item.archived && <button type="button" className="rft-star" disabled={busy || pending}
              aria-label={(item.favourite ? 'Unstar ' : 'Star ')+item.name} aria-pressed={item.favourite}
              onClick={()=>void star({action:'star',id:item.id,favourite:!item.favourite})}><Star/></button>}
          </div>
          <div className="rft-info">
            <div className="rft-labels"><span>{item.category}</span><small>{item.starter ? 'Starter' : item.archived ? 'Deleted' : 'Workspace'}</small></div>
            <h2 title={item.name}>{item.name}</h2>
            <p title={item.subject}>{item.subject}</p>
            <div className="rft-row rft-card-actions">
              {onUse ? <button type="button" onClick={use}>Select <ArrowRight/></button> : <>
                <button type="button" onClick={preview}><Eye/>Preview</button>
                {editable && (item.archived ?
                  <button type="button" onClick={()=>onOpen({task:'restore',item})}><RotateCcw/>Restore</button> :
                  <button type="button" className="rft-edit" onClick={use}><FilePenLine/>{item.starter ? 'Customise' : 'Edit'}</button>)}
                {editable ? <Options item={item} open={onOpen} canDelete={result.canDelete}/> :
                  <button type="button" onClick={()=>exportTemplate(item)}><Download/>Export</button>}
              </>}
            </div>
          </div>
        </article>;
      })}
    </section>
    {!failure && !pending && result && !count && <div className="rft-empty">
      <Library size={28}/><h2>{params.source === 'starred' ? 'No favourites in this view' : 'No matching templates'}</h2>
      <p>{params.q || params.category ? 'Try another search or clear your filters.' :
        params.source === 'starred' ? 'Select a star to keep a design here.' :
        params.source === 'blocks' ? 'Save a block in the email designer to use it across campaigns.' :
        params.source === 'trash' ? 'Deleted templates will appear here.' : 'Choose a starter or create a template.'}</p>
      <button type="button" onClick={()=>change(all)}>View all templates</button>
    </div>}
    {result && result.pages>1 && <nav aria-label="Template pages" className="rft-row rft-pages">
      <button type="button" disabled={pending || result.page <= 1} onClick={()=>change({page:result.page-1})}><ChevronLeft/>Previous</button>
      <span>Page {result.page} of {result.pages}</span>
      <button type="button" disabled={pending || result.page >= result.pages} onClick={()=>change({page:result.page+1})}>Next<ChevronRight/></button>
    </nav>}
  </div>;
}

export function TemplatePicker({ choose }:{ choose:(template:Card)=>void }) {
  const [visible,setVisible] = useState(false);
  return <Dialog open={visible} onOpenChange={setVisible}>
    <button type="button" className="rfb-library" onClick={()=>setVisible(true)}><LayoutGrid/>Browse gallery</button>
    {visible && <DialogContent className="rft rft-modal rft-picker">
      <DialogTitle>Choose a template</DialogTitle>
      <DialogDescription>Choosing a design replaces the current email. Undo restores your previous work.</DialogDescription>
      <TemplateBrowser onUse={item=>{choose(item);setVisible(false);}}/>
    </DialogContent>}
  </Dialog>;
}
