'use client';
import { useRef, useState } from 'react';
import Papa from 'papaparse';
import { useRouter } from 'next/navigation';
const fields = ['email','firstName','lastName','company','jobTitle','phone','tags'];
export function AdvancedImport() {
  const router=useRouter(), input=useRef<HTMLInputElement>(null);
  const [rows,setRows]=useState<Record<string,string>[]>([]),[headers,setHeaders]=useState<string[]>([]),[mapping,setMapping]=useState<Record<string,string>>({});
  const [duplicates,setDuplicates]=useState('skip'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[summary,setSummary]=useState(''),[errors,setErrors]=useState<{row:number;error:string}[]>([]);
  function file(file:File|undefined){
    if (!file || busy) return;
    if (input.current) input.current.value = '';
    setError(''); setSummary(''); setRows([]); setErrors([]);
    if(file.size>1048576){setError('Maximum file size is 1 MB.');return;}
    Papa.parse<Record<string,string>>(file,{header:true,skipEmptyLines:'greedy',transformHeader:h=>h.trim(),complete:result=>{
      if(result.errors.length||!result.data.length||result.data.length>500){setError('Use a valid CSV with headers and 1–500 rows.');return;}
      const columns=result.meta.fields||[];if (columns.some(header => !header) || Object.keys(result.meta.renamedHeaders || {}).length) {
        setError('Give each CSV column a unique, non-empty header.'); return;
      }
      if(columns.length>30){setError('Use no more than 30 CSV columns.');return;}
      const guessed:Record<string,string>={};for(const field of fields)guessed[field]=columns.find(h=>h.toLowerCase().replace(/[ _]/g,'')===field.toLowerCase())||'';
      setMapping(guessed);setHeaders(columns);setRows(result.data);
    },error:()=>setError('File could not be read')});
  }
  const sources = fields.map(field => mapping[field]).filter(Boolean);
  const conflict = new Set(sources).size !== sources.length;
  const mapped = rows.map(row => Object.fromEntries([
    ...Object.entries(row).filter(([header]) => !sources.includes(header) && !fields.includes(header)),
    ...fields.filter(field => mapping[field]).map(field => [field, row[mapping[field]] || '']),
  ]));
  const seen = new Set<string>();
  const invalid = mapped.flatMap((row,index) => {
    const email = row.email?.trim().toLowerCase();
    if (!email || email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(email)) return [{ row:index+2,error:'Invalid email' }];
    if (seen.has(email)) return [{ row:index+2,error:'Duplicate in file' }];
    seen.add(email);
    return [];
  });
  async function submit(){setBusy(true);setError('');try{
    if (invalid.length === rows.length) throw new Error('Correct the email values before importing');
    if(conflict)throw new Error('Map each source column once');
    if(!mapping.email)throw new Error('Map the required email field first');
    const payload = JSON.stringify({ action:'import', rows:mapped, duplicates });
    if (new Blob([payload]).size > 1048576) throw new Error('Mapped data exceeds 1 MB. Import a smaller batch.');
    const response = await fetch('/api/manage/contacts', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:payload,
    });
    const value=await response.json();if(!response.ok)throw new Error(value.error || 'Import failed');
    setErrors(value.errors);
    if (!value.invalid) setRows([]);
    setSummary(`${value.imported} imported; ${value.skipped} existing/archived skipped; ${value.invalid} invalid or within-file duplicates. No emails sent.`);router.refresh();
  }catch(caught){setError(caught instanceof Error?caught.message:'Import failed');}finally{setBusy(false);}}
  function downloadErrors(){const content='row,error\r\n'+errors.map(e=>`${e.row},"${e.error.replace(/"/g,'""')}"`).join('\r\n');const url=URL.createObjectURL(new Blob([content],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='reachflow-import-errors.csv';a.click();URL.revokeObjectURL(url);}
  return <details className="rf-dash-panel rf-manage-form"><summary>Import CSV · map columns and review before importing</summary><div className="rf-manage-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();file(e.dataTransfer.files[0]);}}><p>Drop a CSV here or choose a file. Up to 500 rows / 1 MB.</p><label>Choose CSV<input ref={input} type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>file(e.target.files?.[0])}/></label></div>{error&&<p role="alert" className="rf-manage-error">{error}</p>}{rows.length>0&&<><div className="rf-manage-mapping">{fields.map(field=><label key={field}>{field}{field==='email'?' (required)':''}<select value={mapping[field]||''} onChange={e=>setMapping({...mapping,[field]:e.target.value})}><option value="">Do not map</option>{headers.map(h=><option key={h}>{h}</option>)}</select></label>)}</div>{conflict && <p role="alert" className="rf-manage-error">Map each source column once.</p>}<label>Existing email duplicates<select value={duplicates} onChange={e=>setDuplicates(e.target.value)}><option value="skip">Skip existing contacts</option><option value="update">Update existing contact fields</option></select></label><p>Archived contacts stay archived. Re-importing never clears unsubscribe or suppression records. Unmapped extra columns become custom fields. Positive suppression flags are honored even when skipping duplicates. Invalid rows and within-file duplicates are reported and skipped.</p><p>{rows.length} rows detected · {invalid.length} invalid or duplicate emails. Preview of first five:</p><div className="rf-dash-table-scroll"><table><thead><tr>{fields.map(f=><th key={f} scope="col">{f}</th>)}</tr></thead><tbody>{mapped.slice(0,5).map((row,i)=><tr key={i}>{fields.map(f=><td key={f}>{row[f]||'—'}</td>)}</tr>)}</tbody></table></div>{invalid.length>0&&<p role="status">Invalid or duplicate rows: {invalid.slice(0,20).map(r=>r.row).join(', ')}</p>}<button className="rf-dash-button" disabled={busy||!mapping.email||conflict||invalid.length===rows.length} onClick={()=>void submit()}>{busy?'Importing…':'Confirm import of valid rows'}</button></>}{summary&&<p role="status">{summary}</p>}{errors.length>0&&<button className="rf-dash-text-link" onClick={downloadErrors}>Download row error report</button>}</details>;
}
