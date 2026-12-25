'use client';
import { useRef, useState, type FormEvent } from 'react';
import { Upload, ArrowRight, FileCode2, Trash2, Undo2, Save } from 'lucide-react';
import Link from 'next/link';
import { DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ContentEditor } from './ContentEditor';
import { TemplatePreview } from './TemplatePreview';
import { categories, groups, type Template, type Card } from '@/lib/management/library';
import { layout, piece, serialize, type EditorValue } from '@/lib/management/design';

export type Task = 'preview'|'new'|'edit'|'rename'|'import'|'duplicate'|'delete'|'archive'|'restore';
export type Choice = { task:Task; item?:Card };
export type Mutate = (body:Record<string,unknown>) => Promise<{id:string}>;
const titles = {
  new:'New template', edit:'Edit template', rename:'Rename template', import:'Import HTML', preview:'Preview',
  duplicate:'Duplicate template', delete:'Delete template', archive:'Archive template',restore:'Restore template',
};
const initial = () => serialize({subject:'',layout,pieces:[
  {...piece('heading','intro'),content:'Hello {{firstName}},',padding:24},
  {...piece('text','body'),content:'Write your message here.',padding:24},
]});

type Props = Choice & {
  modified:()=>void; close:()=>void; run:Mutate; busy:boolean; error:string; templates:Template[]; fields:string[];
  options:string[]; editable:boolean;
};
export function TemplateDialog({ task,item,modified,close,run,busy,error,templates,fields,options,editable }:Props) {
  const editing = task === 'edit' || task === 'new';
  const [start] = useState(() => item ? {subject:item.subject,html:item.htmlBody,blocks:item.editorBlocks} : initial());
  const design = useRef<EditorValue>(start);
  const form = useRef<HTMLFormElement>(null);
  const [local,setLocal] = useState('');
  const [name,setName] = useState(item ? (task === 'duplicate' ? item.name.slice(0,180)+' (copy)' : item.name) : '');
  const [category,setCategory] = useState(item?.category || categories[0]);
  const [subject,setSubject] = useState('');
  const [raw,setRaw] = useState('');
  const confirm = task === 'archive' || task === 'delete' || task === 'restore';
  const status = busy ? 'Saving...' : 'Template';
  const actions = (label:string) => <div className="rft-end">
    <button type="button" disabled={busy} onClick={close}>Cancel</button>
    <button className={'rft-primary '+ (task === 'delete' ? 'rft-danger' : '')} type="submit" disabled={busy}>
      {confirm ? task === 'restore' ? <Undo2/> : <Trash2/> : <Save/>}{busy ? 'Working...' : label}
    </button>
  </div>;
  function submit(event:FormEvent) {
    event.preventDefault();
    if (busy) return;
    setLocal('');
    const base = item && !(editing && item.starter) ? {id:item.id,revision:item.revision} : {};
    if (!confirm && !name.trim()) return setLocal('Give your template a name.');
    if (editing) {
      const current = design.current;
      if (!current.subject.trim()) return setLocal('Enter a subject in the editor.');
      return void run({...base,action:'save',name,category,subject:current.subject,htmlBody:current.html,editorBlocks:current.blocks});
    }
    void run({ ...base, action:task, ...(confirm ? {confirm:true} : {name,category}), ...(task === 'import' ? {subject,htmlBody:raw} : {}) });
  }
  function save() { form.current?.requestSubmit(); }
  if (task === 'preview' && item) return <DialogContent className="rft rft-modal rft-preview">
    <TemplatePreview item={item} />
    {item.starter && <p className="rft-note">Customise the example links and brand details before using this starter.</p>}
    <div className="rft-end">
      <button type="button" onClick={close}>Close</button>
      {editable && !item.archived && <Link className="rft-primary" href={'/app/campaigns/new?template='+item.id}>Use in campaign <ArrowRight/></Link>}
    </div>
  </DialogContent>;
  return <DialogContent className={'rft rft-modal '+ (editing ? 'rft-designer' : '')}>
    <DialogTitle>{item?.starter && editing ? 'Customise starter' : titles[task]}</DialogTitle>
    <DialogDescription>
      {confirm ? (task === 'restore' ? 'Make this design available in the workspace again.' :
        'This removes the design from the active library. Existing campaign copies stay intact. You can restore it in Trash.') :
        editing && item?.starter ? 'Customise this starter and replace sample links before use. Saving creates a workspace copy.' :
        editing ? 'Save to share the design with your workspace. Existing campaigns retain their own copies.' :
        task === 'import' ? 'Choose a .html file or paste the source. Imports open as an editable HTML block with an unsubscribe footer.' :
        'Changes apply to this workspace.'}
    </DialogDescription>
    <form ref={form} onSubmit={submit} onChange={modified} className="rft-form">
      {confirm ? <strong>{item?.name}</strong> : <>
        <div className="rft-pair">
          <label>Template name<input value={name} onChange={e=>setName(e.target.value)} required maxLength={200} placeholder="e.g. Customer welcome" /></label>
          {task !== 'duplicate' && <label>Category<input list="template-category" value={category} onChange={e=>setCategory(e.target.value)}
            required maxLength={60} placeholder="Select or enter a category" />
            <datalist id="template-category">
              {[...new Set([...categories,...options,...groups,'General'])].map(entry=><option key={entry} value={entry}/>)}
            </datalist>
          </label>}
        </div>
        {task === 'import' && <>
          <label>Email subject<input required maxLength={300} value={subject} onChange={e=>setSubject(e.target.value)} /></label>
          <label className="rft-file"><Upload/> Choose an HTML file
            <input type="file" accept=".html,.htm,text/html" onChange={async e=>{
              const file = e.target.files?.[0]; if (!file) return;
              e.target.value=''; setLocal('');
              if (file.size > 180000 || !/\.html?$/i.test(file.name)) return setLocal('Choose an HTML file up to 180 KB.');
              try {
                const source = await file.text();
                setRaw(source);
                if (!name.trim()) setName(file.name.replace(/\.html?$/i,'').slice(0,200));
                if (!subject.trim()) setSubject(source.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim().slice(0,300) || '');
              } catch { setLocal('Could not read this file. Paste your HTML instead.'); }
            }}/>
          </label>
          <label>HTML source<textarea rows={7} required maxLength={180000} value={raw} onChange={e=>setRaw(e.target.value)} placeholder="<table>…</table>" /></label>
          <p className="rft-note"><FileCode2 />Scripts, forms and unsupported HTML are removed. Replace example links before use.</p>
        </>}
      </>}
      {!editing && actions(task === 'rename' ? 'Save changes' : titles[task])}
    </form>
    {(error || local) && <p role="alert" className="rft-error">{local || error}</p>}
    {editing && <ContentEditor subject={start.subject} html={start.html} blocks={start.blocks}
      templates={templates} fields={fields} busy={busy} status={status} error={error || local}
      onChange={next=>{modified();design.current=next;setLocal('');}} onNext={save} onBack={close} onSave={save} />}
  </DialogContent>;
}
