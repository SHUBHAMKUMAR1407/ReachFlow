'use client';
import { categories } from '@/lib/management/library';
import { useState, type FormEvent } from 'react';
export function CampaignTemplateSave({campaignId,name}:{campaignId:string;name:string}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function save(event:FormEvent<HTMLFormElement>){event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));setBusy(true);try{const response=await fetch('/api/manage/templates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...values,action:'from-campaign',campaignId})});const result=await response.json();if(!response.ok)throw new Error(result.error);setMessage('Reusable template saved. No emails sent.');}catch(error){setMessage(error instanceof Error?error.message:'Save failed');}finally{setBusy(false);}}
 return <details className="rf-dash-panel rf-manage-form"><summary>Save campaign content as a reusable template</summary><form onSubmit={save}><label>Template name<input name="name" required defaultValue={name} maxLength={200}/></label><label>Category<input list="campaign-template-categories" name="category" maxLength={60} defaultValue="Campaigns"/><datalist id="campaign-template-categories">{categories.map(name=><option value={name} key={name}/>)}</datalist></label><button className="rf-dash-button" disabled={busy}>Save template copy</button>{message&&<p role="status">{message}</p>}</form></details>;
}
