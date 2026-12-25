'use client';
import { groups } from '@/lib/management/library';
import { useRef, useState } from 'react';
import { AlignLeft, AlignCenter, AlignRight, Bold, Italic, BookmarkPlus } from 'lucide-react';
import { aligns, fonts, issue, names, safeUrl, type Piece, type Design } from '@/lib/management/design';

type Settings = Design['layout'];
function Colour({ title, value, update }: { title:string; value:string; update:(hex:string)=>void }) {
  return <label className="rfb-colour">{title}<span>
    <input type="color" value={value} onChange={event => update(event.target.value)} />
    {value.toUpperCase()}
  </span></label>;
}

export function LayoutInspector({ settings, update }: { settings: Settings; update: (change:Partial<Settings>)=>void }) {
  return <>
    <h3>Email settings</h3>
    <label>Language code<input value={settings.language} maxLength={5} placeholder="en" onChange={e => update({language:e.target.value})} /></label>
    <Colour title="Page background" value={settings.background} update={background => update({background})} />
    <Colour title="Email background" value={settings.paper} update={paper => update({paper})} />
    <label>Footer message<textarea rows={4} value={settings.footer} maxLength={500} onChange={e => update({footer:e.target.value})} /></label>
    <p>The unsubscribe link is required. Each recipient gets a unique destination at delivery.</p>
  </>;
}

type Props = {
  block: Piece;
  update: (change: Partial<Piece>) => void;
  saveBlock: (name:string, category:string) => Promise<void>;
  focus: (field:'content'|'right', input:HTMLTextAreaElement) => void;
};
export function DesignInspector({ block:b, update, saveBlock, focus }: Props) {
  const [category,setCategory] = useState<string>(groups[0]);
  const [name,setName] = useState(''), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const typography = !['image','spacer','divider','html'].includes(b.type);
  const action = b.type === 'button' || b.type === 'social';
  const issueText = issue(b);
  function number(label:string, key:'width'|'padding'|'height'|'size'|'radius', min:number, max:number) {
    return <label>{label}<span className="rfb-slider">
      <input type="range" min={min} max={max} value={b[key]} onChange={event => update({[key]:Number(event.target.value)})} />
      <output>{b[key]}{key === 'width' ? '%' : 'px'}</output>
    </span></label>;
  }
  async function store() {
    setBusy(true); setError('');
    try { await saveBlock(name,category); setName(''); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save block'); }
    finally { setBusy(false); }
  }
  return <>
    <h3>{names[b.type]}</h3>
    {b.type === 'image' ? <>
      <label>Image URL<input type="url" placeholder="https://" value={b.content.startsWith('data:') ? '' : b.content}
        onChange={e => update({content:e.target.value})} /></label>
      <input hidden type="file" ref={file} accept="image/png,image/jpeg,image/gif,image/webp" onChange={event => {
        const image = event.target.files?.[0];
        if (!image) return;
        event.target.value = '';
        if (image.size > 90000) return setError('Use a file under 90 KB or an image URL.');
        const reader = new FileReader();
        reader.onload = () => {
          if (!file.current) return;
          const value = String(reader.result);
          if (!safeUrl(value,true)) return setError('Choose a PNG, JPEG, GIF or WebP image');
          setError(''); update({ content:value });
        };
        reader.onerror = () => setError('Unable to read this image');
        reader.readAsDataURL(image);
      }} />
      <button type="button" onClick={() => file.current?.click()}>{b.content.startsWith('data:') ? 'Replace image' : 'Upload image'}</button>
      <label>Alt text<input maxLength={500} value={b.alt} onChange={e => update({alt:e.target.value})} /></label>
      {number('Image width','width',10,100)}
    </> : !['spacer','divider'].includes(b.type) && <>
      <label>{action ? 'Link label' : b.type === 'columns' ? 'Left column' : b.type === 'html' ? 'HTML source' : 'Content'}
        <textarea key={b.id} rows={b.type === 'html' ? 12 : 5} value={b.content} maxLength={200000}
          onFocus={e => focus('content',e.currentTarget)} onChange={e => update({ content:e.target.value })} />
      </label>
      {b.type === 'columns' && <label>Right column<textarea rows={5} value={b.right} maxLength={20000}
        onFocus={e => focus('right',e.currentTarget)} onChange={e => update({right:e.target.value})} /></label>}
    </>}
    {(action || b.type === 'image') && <label>Destination{!action && ' (optional)'}<input value={b.link} maxLength={2048}
      placeholder="https://" onChange={e => update({link:e.target.value.trim()})} /></label>}
    {issueText && <p role="status" className="rfb-warning">{issueText}</p>}
    {b.type === 'heading' && <label>Heading level<select value={b.level} onChange={e => update({level:Number(e.target.value)})}>
      {[1,2,3,4].map(n => <option key={n} value={n}>Heading {n}</option>)}
    </select></label>}
    {typography && <>
      <label>Typeface<select value={b.font} onChange={e => update({font:e.target.value as Piece['font']})}>
        {fonts.map(font => <option key={font}>{font}</option>)}
      </select></label>
      {number('Font size','size',10,72)}
    </>}
    <div className="rfb-buttons">
      {typography && <><button type="button" title="Bold" aria-pressed={b.bold} onClick={() => update({bold:!b.bold})}><Bold /></button>
        <button type="button" title="Italic" aria-pressed={b.italic} onClick={() => update({italic:!b.italic})}><Italic /></button></>}
      {aligns.map((align,index) => {
        const Icon = [AlignLeft,AlignCenter,AlignRight][index];
        return <button type="button" title={'Align ' + align} aria-label={'Align ' + align} key={align} aria-pressed={b.align===align} onClick={() => update({align})}><Icon /></button>;
      })}
    </div>
    {typography && <Colour title="Text colour" value={b.color} update={color => update({color})} />}
    {(b.type === 'button' || b.type === 'divider') && <Colour title={b.type === 'button' ? 'Button colour' : 'Line colour'} value={b.accent} update={accent => update({accent})} />}
    <Colour title="Background" value={b.background} update={background => update({background})} />
    {number('Padding','padding',0,80)}
    {['spacer','divider'].includes(b.type) && number('Height','height',1,b.type === 'divider' ? 12 : 200)}
    {['image','button'].includes(b.type) && number('Corner radius','radius',0,50)}
    <details>
      <summary><BookmarkPlus size={15} /> Save to library</summary>
      <label>Element type<select value={category} onChange={e=>setCategory(e.target.value)}>
        {groups.map(group=><option key={group}>{group}</option>)}
      </select></label>
      {category === groups[2] && <p>When inserted, this block also sets the footer message.</p>}
      <label>Block name<input value={name} maxLength={200} onChange={e => setName(e.target.value)} /></label>
      <button type="button" disabled={busy || !name.trim() || !!issueText} onClick={() => void store()}>{busy ? 'Saving...' : 'Save reusable block'}</button>
    </details>
    {error && <p role="alert">{error}</p>}
  </>;
}
