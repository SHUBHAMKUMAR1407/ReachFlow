'use client';
import { Fragment, useRef, useState, type KeyboardEvent } from 'react';
import {
  DndContext, DragOverlay, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent,
} from '@dnd-kit/core';
import {
  ArrowLeft, ArrowRight, Check, Code2, Download, Laptop, Layers, Monitor, Plus,
  Redo2, Save, Settings2, Smartphone, Undo2, Upload, X,
} from 'lucide-react';
import {
  baseFields, initialDesign, issue, kinds, names, piece, serialize, renderEmail,
  type Kind, type Piece, type EditorValue, type Design,
} from '@/lib/management/design';
import type { ComposerData } from '@/lib/management/types';
import { previewDocument } from '@/lib/email-preview';
import { Tile, Slot, CanvasBlock } from './DesignCanvas';
import { DesignInspector, LayoutInspector } from './DesignInspector';
import { TemplatePicker } from './TemplateBrowser';
import { isElement, groups } from '@/lib/management/library';
import './designer.css';

type Template = ComposerData['templates'][number];
type Props = {
  subject:string; html:string; blocks?:unknown;
  onChange: (value:EditorValue) => void;
  onNext: () => void; onBack: () => void; onSave: () => void;
  busy: boolean; status:string; error?:string;
  templates?:Template[]; fields?:string[];
};
type History = { past:Design[]; current:Design; future:Design[] };
type Input = HTMLInputElement | HTMLTextAreaElement;
function key() { return crypto.randomUUID(); }
function fromTemplate(template:Template) {
  return initialDesign(template.subject,template.htmlBody,template.editorBlocks);
}
export function ContentEditor(props:Props) {
  const [history,setHistory] = useState<History>(() => {
    const design = initialDesign(props.subject,props.html,props.blocks);
    return { past:[], current:design, future:[] };
  });
  const doc = history.current, pieces = doc.pieces;
  const [selection,setSelection] = useState(pieces[0]?.id || '');
  const [mode,setMode] = useState<'edit'|'desktop'|'mobile'|'code'>('edit');
  const [drag,setDrag] = useState('');
  const [local,setLocal] = useState<Template[]>([]);
  const [message,setMessage] = useState(''), [problem,setProblem] = useState('');
  const [copied,setCopied] = useState(false), [drawer,setDrawer] = useState<'blocks'|'canvas'|'styles'>('canvas');
  const [custom,setCustom] = useState(''), [prompt,setPrompt] = useState(''), [generating,setGenerating] = useState(false);
  const target = useRef<{ name:'content'|'right'|'subject'|'preheader'; input:Input; id?:string } | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const sensors = useSensors(useSensor(PointerSensor,{activationConstraint:{distance:6}}),useSensor(KeyboardSensor));
  const block = pieces.find(row => row.id === selection);
  const library = [...local,...(props.templates ?? [])];
  const tokens = [...new Set([...baseFields,...(props.fields || [])])];
  const value = serialize(doc);
  function commit(next:Design, id = selection) {
    if (next.pieces.length > 99) return setProblem('Use at most 99 blocks');
    if (JSON.stringify([next.layout,...next.pieces]).length > 200000 || renderEmail(next).length > 200000) {
      return setProblem('Design is too large. Try a smaller image or shorter HTML.');
    }
    setHistory({ past:[...history.past.slice(-49),doc], current:next, future:[] });
    setSelection(id); setProblem(''); setMessage(''); setCopied(false);
    props.onChange(serialize(next));
  }
  function changeLayout(changes:Partial<Design['layout']>) {
    commit({ ...doc, layout:{ ...doc.layout, ...changes } });
  }
  function patch(changes:Partial<Piece>) {
    commit({ ...doc, pieces:pieces.map(item => item === block ? { ...item,...changes } : item) });
  }
  function restore(undo:boolean) {
    const next = undo ? history.past.at(-1) : history.future[0];
    if (!next) return;
    setHistory({
      past:undo ? history.past.slice(0,-1) : [...history.past,doc], current:next,
      future:undo ? [doc,...history.future] : history.future.slice(1),
    });
    if (!next.pieces.some(item => item.id === selection)) setSelection(next.pieces[0]?.id ?? '');
    setProblem(''); setMessage(''); setCopied(false); props.onChange(serialize(next));
  }
  function shortcut(event:KeyboardEvent) {
    if (!event.metaKey && !event.ctrlKey) return;
    const letter = event.key.toLowerCase();
    if (!['z','y','s'].includes(letter)) return;
    event.preventDefault();
    if (letter === 's') { if (!props.busy) props.onSave(); }
    else restore(letter === 'z' && !event.shiftKey);
  }
  function select(id:string) {
    setSelection(id); setDrawer('styles');
  }
  function insert(b:Piece, position = pieces.length) {
    const rows = pieces.slice();
    rows.splice(position,0,b);
    commit({ ...doc, pieces:rows },b.id);
    setMode('edit'); setDrawer('styles');
    requestAnimationFrame(() => document.getElementById('rfb-'+b.id)?.scrollIntoView({block:'nearest'}));
  }
  function reorder(start:number, end:number) {
    if (start === end) return;
    const rows = pieces.slice(), [item] = rows.splice(start,1);
    rows.splice(end,0,item);
    commit({ ...doc, pieces:rows },item.id);
    setMessage('Moved ' + names[item.type] + ' to position ' + (end+1));
  }
  function drop({ active,over }:DragEndEvent) {
    setDrag('');
    if (!over) return;
    const position = Number(over.data.current?.index);
    if (!Number.isInteger(position)) return;
    const type = active.data.current?.type;
    if (type) insert({ ...piece(type,key()), background:doc.layout.paper },position);
    else {
      const start = Number(active.data.current?.index);
      reorder(start,position > start ? position - 1 : position);
    }
  }
  function variable(name:string) {
    if (!/^[A-Za-z][A-Za-z0-9_ -]{0,79}$/.test(name)) return setProblem('Use a contact field name starting with a letter');
    const token = '{{' + name + '}}';
    const last = target.current;
    const active = last?.input.isConnected && (!last.id || last.id === selection) ? last : null;
    if (!active && (!block || ['image','spacer','divider'].includes(block.type))) {
      return setProblem('Select a content field, subject or preheader first');
    }
    const field = active?.name ?? 'content';
    const current = field === 'subject' ? doc.subject : field === 'preheader' ? doc.layout.preheader : block?.[field] ?? '';
    const position = active?.input.selectionStart ?? current.length;
    const updated = current.slice(0,position) + token + current.slice(active?.input.selectionEnd ?? position);
    if (field === 'subject') commit({ ...doc, subject:updated });
    else if (field === 'preheader') changeLayout({preheader:updated});
    else patch({[field]:updated});
    if (active) {
      active.input.focus();
      requestAnimationFrame(() => active.input.setSelectionRange(position+token.length,position+token.length));
    }
  }
  function insertHtml(source:string) {
    if (!source.trim() || source.length > 190000) return setProblem('Import up to 190,000 characters of HTML');
    insert({ ...piece('html',key()), content:source, padding:0 });
  }
  async function generate() {
    setGenerating(true); setProblem('');
    try {
      const response = await fetch('/api/generate-html',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})});
      const result = await response.json();
      if (!response.ok || typeof result.html !== 'string') throw new Error('Generation unavailable');
      insertHtml(result.html);
    } catch { setProblem('Could not generate HTML. Check the configured integration.'); }
    finally { setGenerating(false); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([value.html],{type:'text/html;charset=utf-8'}));
    const anchor = document.createElement('a');
    anchor.href=url; anchor.download='email.html'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  async function saveBlock(name:string, category:string) {
    if (!block) return;
    if (!name.trim()) throw new Error('Name this block');
    const content = serialize({subject:name, layout:doc.layout, pieces:[block]});
    const response = await fetch('/api/manage/templates',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'save',name,category,subject:name,editorBlocks:content.blocks,htmlBody:content.html}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Block unavailable');
    setLocal(items => [{id:result.id, name, subject:name, htmlBody:content.html, editorBlocks:content.blocks, revision:1, category},...items]);
    setMessage('Saved ' + name + ' to the workspace library');
  }
  function applyTemplate(template:Template) {
    const next = fromTemplate(template);
    if (isElement(template.category)) {
      if (!next.pieces.length) return setProblem('This element is empty');
      if (pieces.length+next.pieces.length > 99) return setProblem('Use at most 99 blocks');
      const copies = next.pieces.map(entry => ({...entry,id:key()}));
      const position = template.category === groups[1] ? 0 : pieces.length;
      const rows = pieces.slice();
      rows.splice(position,0,...copies);
      commit({...doc,pieces:rows,layout:template.category === groups[2] ? {...doc.layout,footer:next.layout.footer} : doc.layout},copies[0]?.id || '');
    } else commit(next,next.pieces[0]?.id ?? '');
    setDrawer('canvas');
  }
  const warning = pieces.find(b => issue(b));
  const languageError = !/^[a-z]{2}(-[A-Z]{2})?$/.test(doc.layout.language) ? 'Use a language code such as en or en-US' : '';
  const count = pieces.length;
  return <div className="rfb" data-view={mode} data-drawer={drawer} onKeyDown={shortcut}>
    <div className="rfb-bar">
      <div className="rfb-buttons">
        <button type="button" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!history.past.length} onClick={() => restore(true)}><Undo2 /></button>
        <button type="button" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!history.future.length} onClick={() => restore(false)}><Redo2 /></button>
      </div>
      <div className="rfb-buttons" role="group" aria-label="Email view">
        <button type="button" aria-pressed={mode === 'edit'} onClick={() => setMode('edit')}>Design</button>
        <button type="button" title="Desktop preview" aria-pressed={mode === 'desktop'} onClick={() => setMode('desktop')}><Monitor />Desktop</button>
        <button type="button" title="Mobile preview" aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}><Smartphone />Mobile</button>
        <button type="button" title="HTML export" aria-pressed={mode === 'code'} onClick={() => setMode('code')}><Code2 />HTML</button>
      </div>
      <div className="rfb-save">
        <span role="status">{props.status}</span>
        <button className="rfb-primary" type="button" disabled={props.busy} onClick={props.onSave}><Save />Save</button>
      </div>
    </div>
    <div className="rfb-envelope">
      <label>Subject<input maxLength={300} value={doc.subject} placeholder="Subject line" onFocus={e => target.current = { name:'subject',input:e.currentTarget }} onChange={e => commit({...doc,subject:e.target.value})} /></label>
      <label>Preheader<input maxLength={160} placeholder="Preview text for the inbox" value={doc.layout.preheader} onFocus={e => target.current = { name:'preheader',input:e.currentTarget }} onChange={e => changeLayout({preheader:e.target.value})} /></label>
    </div>
    {(problem || props.error || languageError) && <p role="alert" className="rfb-warning">{problem || props.error || languageError}</p>}
    <div className="rfb-mobile-tabs">
      <button type="button" aria-pressed={drawer === 'blocks'} onClick={() => setDrawer('blocks')}><Plus />Blocks</button>
      <button type="button" aria-pressed={drawer === 'canvas'} onClick={() => setDrawer('canvas')}><Laptop />Canvas</button>
      <button type="button" aria-pressed={drawer === 'styles'} onClick={() => setDrawer('styles')}><Settings2 />Properties</button>
    </div>
    {mode === 'edit' ? <DndContext sensors={sensors} collisionDetection={closestCenter}
      onDragStart={({active}) => setDrag(names[active.data.current?.type as Kind] || 'Move block')}
      onDragCancel={() => setDrag('')} onDragEnd={drop}>
      <div className="rfb-workbench">
        <aside className="rfb-palette" aria-label="Content library">
          <h3>Content blocks</h3>
          <div className="rfb-grid">{kinds.map(type => <Tile key={type} type={type} onAdd={() => insert({ ...piece(type,key()), background:doc.layout.paper })} />)}</div>
          <TemplatePicker choose={applyTemplate}/>
          <details open>
            <summary><Layers size={15}/> Saved elements</summary>
            {library.filter(t=>isElement(t.category)).map(t=>
              <button className="rfb-library" type="button" key={t.id} onClick={()=>applyTemplate(t)}>
                <Plus/>{t.name}
              </button>)}
            {!library.some(t=>isElement(t.category)) && <p>Save a header, footer or brand element from Properties.</p>}
          </details>
          <details>
            <summary><Layers size={15}/> Workspace</summary>
            {library.filter(t=>!isElement(t.category)).map(t=><button type="button" className="rfb-library" key={t.id} onClick={()=>applyTemplate(t)}>{t.name}</button>)}
            <p>Use the gallery to search the full library. Undo restores your previous design.</p>
          </details>
          <details>
            <summary><Code2 size={15} /> Import HTML</summary>
            <input hidden type="file" accept=".htm,.html,text/html" ref={upload} onChange={async e => {
              const file = e.target.files?.[0]; if (!file) return;
              e.target.value = '';
              if (file.size > 200000) return setProblem('Choose an HTML file under 200 KB');
              try { insertHtml(await file.text()); } catch { setProblem('Cannot read this file'); }
            }} />
            <button type="button" onClick={() => upload.current?.click()}><Upload />Choose file</button>
            <p>Imported designs remain editable as HTML blocks. Scripts are removed on save.</p>
            <label>Generate HTML with AI<textarea rows={3} value={prompt} maxLength={2000} onChange={e => setPrompt(e.target.value)} /></label>
            <button type="button" disabled={generating || !prompt.trim()} onClick={() => void generate()}>{generating ? 'Generating...' : 'Generate HTML'}</button>
          </details>
        </aside>
        <section aria-label="Email canvas" className="rfb-stage" style={{backgroundColor:doc.layout.background}}>
          <div className="rfb-meta"><span>{count} {count === 1 ? 'block' : 'blocks'}</span><span>600 px</span></div>
          <div className="rfb-paper" style={{backgroundColor:doc.layout.paper}}>
            <Slot index={0} />
            {!count && <button type="button" className="rfb-empty" onClick={() => insert(piece('text',key()))}><Plus />Drop a block here or add text</button>}
            {pieces.map((item,index) => <Fragment key={item.id}>
              <div id={'rfb-'+item.id}>
                <CanvasBlock block={item} index={index} count={count} selected={item===block}
                  select={() => select(item.id)} duplicate={() => insert({...item,id:key()},index+1)}
                  remove={() => commit({...doc,pieces:pieces.filter(b => b !== item)},pieces[index+1]?.id || pieces[index-1]?.id || '')}
                  move={end => reorder(index,end)} />
              </div>
              <Slot index={index+1} />
            </Fragment>)}
            <button type="button" className="rfb-foot" onClick={() => select('')}>{doc.layout.footer}<u>Unsubscribe</u></button>
          </div>
        </section>
        <aside className="rfb-inspector" aria-label="Design properties">
          <div className="rfb-buttons"><button type="button" aria-pressed={!!block} disabled={!selection} onClick={() => select(selection)}>Block</button>
            <button type="button" aria-pressed={!block} onClick={() => select('')}>Email</button></div>
          {block ? <DesignInspector key={block.id} block={block} update={patch} saveBlock={saveBlock}
            focus={(name,input) => target.current={name,input,id:block.id}} /> :
            <LayoutInspector settings={doc.layout} update={changeLayout} />}
          <details open>
            <summary>Personalisation</summary>
            <p>Insert at the cursor in a text field or the subject.</p>
            <div className="rfb-fields">{tokens.map(name => <button type="button" key={name} onClick={() => variable(name)}>{name}</button>)}</div>
            <label>Custom field name<input maxLength={80} value={custom} onChange={e => setCustom(e.target.value)} /></label>
            <button type="button" disabled={!custom.trim()} onClick={() => variable(custom.trim())}>Insert field</button>
          </details>
        </aside>
      </div>
      <DragOverlay dropAnimation={null}>{drag && <div className="rfb-ghost">{drag}</div>}</DragOverlay>
    </DndContext> : <section className="rfb-review">
      <div className="rfb-meta">
        <span>{mode === 'code' ? 'HTML source' : 'Sandboxed preview · remote assets blocked'}</span>
        <div className="rfb-buttons">
          <button type="button" onClick={download}><Download />Export HTML</button>
          <button type="button" aria-label="Close preview" onClick={() => setMode('edit')}><X /></button>
        </div>
      </div>
      {mode === 'code' ? <>
        <textarea readOnly aria-label="Generated HTML" value={value.html} />
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(value.html); setCopied(true); }
          catch { setProblem('Select the source code to copy it'); }
        }}>{copied ? <Check /> : <Code2 />}{copied ? 'Copied' : 'Copy HTML'}</button>
        <p>For external use, replace #rf-unsubscribe with the mailing platform’s unsubscribe destination.</p>
      </> : <iframe title={mode + ' email preview'} sandbox="" referrerPolicy="no-referrer"
        srcDoc={previewDocument(value.html)} style={{width:mode === 'mobile' ? 375 : 720}} />}
    </section>}
    <div className="rfb-bottom">
      <button type="button" disabled={props.busy} onClick={props.onBack}><ArrowLeft />Back</button>
      <span aria-live="polite">{message || (warning ? names[warning.type] + ' · ' + issue(warning) : '')}</span>
      <button type="button" className="rfb-primary" disabled={props.busy || !!languageError || !!warning || !count || !doc.subject.trim() || !!props.error} onClick={props.onNext}>Continue<ArrowRight /></button>
    </div>
  </div>;
}
