'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Dialog } from '@/components/ui/dialog';
import type { ComposerData } from '@/lib/management/types';
import { sources, sorts, type Gallery } from '@/lib/management/library';
import { TemplateBrowser } from './TemplateBrowser';
import { TemplateDialog, type Choice } from './TemplateDialog';

const message:Record<string,string> = {
  save:'Template saved',import:'HTML imported',duplicate:'Copy added to your workspace',
  archive:'Template moved to Trash',delete:'Template moved to Trash',restore:'Template restored',
  rename:'Template updated',
};
export function TemplateLibrary({ initial,query }: { initial:Gallery; query:string }) {
  const [filters] = useState(()=>{
    const params = new URLSearchParams(query);
    return {
      q:params.get('q') || '', category:params.get('category') || '',page:initial.page,
      sort:sorts.find(value=>value === params.get('sort')) ?? sorts[0],
      source:sources.find(value=>value === params.get('source')) ?? sources[0],
    };
  });
  const [view,setView] = useState<Choice>();
  const [library,setLibrary] = useState<Pick<ComposerData,'templates'|'fields'>>();
  const [notice,setNotice] = useState(''), [error,setError] = useState('');
  const [busy,setBusy] = useState(false), [refresh,setRefresh] = useState(0);
  const request = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const router = useRouter();
  const dirty = useRef(false);
  function close() {
    if (locked.current) return;
    if (dirty.current && !window.confirm('Close without saving your template changes?')) return;
    request.current?.abort();
    setView(undefined); setError('');
  }
  async function open(choice:Choice) {
    if (locked.current) return;
    dirty.current = false;
    setNotice(''); setError('');
    request.current?.abort();
    if (choice.task !== 'new' && choice.task !== 'edit') return setView(choice);
    const controller = new AbortController();
    request.current = controller;
    try {
      setNotice('Opening designer...');
      const response = await fetch('/api/manage/composer',{cache:'no-store',signal:controller.signal});
      if (!response.ok) throw new Error('The library could not be opened. Check your workspace access.');
      const result:ComposerData = await response.json();
      if (controller.signal.aborted) return;
      setLibrary({templates:result.templates,fields:result.fields});setView(choice);setNotice('');
    } catch (caught) {
      if (!controller.signal.aborted) {
        setNotice('');setError(caught instanceof Error ? caught.message : 'Designer unavailable');
      }
    }
  }
  async function run(body:Record<string,unknown>) {
    if (locked.current) return {id:''};
    locked.current = true;setBusy(true);setNotice('');setError('');
    try {
      const response = await fetch('/api/manage/templates',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Operation unavailable');
      setNotice(body.action === 'star' ? (body.favourite ? 'Added to favourites' : 'Removed from favourites') : message[String(body.action)]);
      dirty.current = false;
      setView(undefined); setRefresh(n=>n+1);
      if (body.action !== 'star') router.refresh();
      return {id:String(result.id)};
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not contact the workspace. Try again.');
      return {id:''};
    } finally { locked.current=false; setBusy(false); }
  }

  return <>
    <TemplateBrowser data={initial} filters={filters} onOpen={choice => void open(choice)} refresh={refresh} error={!view ? error : ''}
      notice={notice} busy={busy} star={run}/>
    <Dialog open={!!view} onOpenChange={show=>{if(!show)close();}}>
      {view && <TemplateDialog {...view} modified={()=>{dirty.current=true;}} close={close} busy={busy} error={error} run={run}
        templates={library?.templates || []} fields={library?.fields || []} options={initial.categories} editable={initial.editable}/>}
    </Dialog>
  </>;
}
