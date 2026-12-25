'use client';
import { useState, useMemo } from 'react';
import { Download, Monitor, Smartphone, Code2 } from 'lucide-react';
import { previewDocument } from '@/lib/email-preview';
import { unsubscribeTag } from '@/lib/management/design';
import { DialogTitle, DialogDescription } from '@/components/ui/dialog';
import type { Card } from '@/lib/management/library';

export function exportTemplate(item:Card) {
  const url = URL.createObjectURL(new Blob([item.htmlBody],{type:'text/html;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = (item.name.replace(/[^a-z0-9_-]+/gi,'-').slice(0,120) || 'template') + '.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

/** No remote assets, script execution, form submission or clickable links in the gallery. */
export function Thumbnail({ item }: { item:Card }) {
  const source = useMemo(() => previewDocument(item.htmlBody),[item.htmlBody]);
  return <span className="rft-thumb" aria-hidden>
    <iframe sandbox="" referrerPolicy="no-referrer" tabIndex={-1} title={item.name+' thumbnail'}
      loading="lazy" srcDoc={source} />
  </span>;
}

export function TemplatePreview({ item }: { item:Card }) {
  const [mode,setMode] = useState<'desktop'|'mobile'|'code'>('desktop');
  const source = useMemo(()=>previewDocument(item.htmlBody),[item.htmlBody]);
  return <>
    <DialogTitle>{item.name}</DialogTitle>
    <DialogDescription>{item.subject}</DialogDescription>
    <div className="rft-row">
      <div className="rft-views" role="group" aria-label="Email preview size">
        <button type="button" aria-pressed={mode === 'desktop'} onClick={() => setMode('desktop')}><Monitor />Desktop</button>
        <button type="button" aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}><Smartphone />Mobile</button>
        <button type="button" aria-pressed={mode === 'code'} onClick={() => setMode('code')}><Code2 />HTML</button>
      </div>
      <button type="button" onClick={() => exportTemplate(item)}><Download />Export HTML</button>
    </div>
    <div className="rft-frame">
      {mode === 'code' ? <textarea readOnly aria-label="Template HTML" value={item.htmlBody} /> :
      <iframe title={mode+' template preview'} referrerPolicy="no-referrer" sandbox=""
        srcDoc={source} style={{width:mode === 'mobile' ? 375 : 710}} />}
    </div>
    <p className="rft-note">{mode === 'code' ? 'For external delivery, replace '+unsubscribeTag+' with your provider’s unsubscribe destination.' : 'Preview blocks remote assets, tracking and link navigation.'}</p>
  </>;
}
