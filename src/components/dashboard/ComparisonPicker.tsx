'use client';

import { useState } from 'react';
import Link from 'next/link';
import { rate, metricLabels, type Filter, type Comparison, reportUrl } from '@/lib/management/report-model';

export function ComparisonPicker({filters,rows}:{filters:Filter;rows:Comparison[]}) {
  const [selection,setSelection]=useState<string[]>(filters.compare?filters.compare.split(','):[]);
  return <details className="ra-compare"><summary>Compare results</summary>
    <div><p>Select two to five rows on this page.</p>
      {rows.map(row=><label key={row.id}><input type="checkbox" checked={selection.includes(row.id)}
        disabled={selection.length>=5&&!selection.includes(row.id)} onChange={event=>setSelection(event.target.checked?
          [...selection,row.id]:selection.filter(key=>key!==row.id))}/>{row.name}</label>)}
      {selection.length>=2 && <Link className="rf-dash-button" href={reportUrl(filters,{compare:selection.join(','),q:'',page:1})}>
        Compare {selection.length}
      </Link>}
    </div>
  </details>;
}


export function ComparisonBars({rows}:{rows:Comparison[]}) {
  const [metric,setMetric]=useState('clicked');
  const values=rows.map(row=>{
    const amount=metric==='opened'||metric==='clicked'||metric==='replied'?rate(row,metric):
      metric==='completion'?(row.enrolled?Math.round(row.completed*10000/row.enrolled)/100:null):
      metric==='delivered'?row.delivered:row.sent;
    return {id:row.id,name:row.name,amount};
  });
  const percent=metric!=='delivered'&&metric!=='sent';
  const ceiling=percent?100:Math.max(...values.map(row=>row.amount||0),1);
  return <section className="rf-dash-panel ra-bars">
    <div className="ra-line">
      <h2>Side-by-side comparison</h2>
      <label>Measure <select value={metric} onChange={event=>setMetric(event.target.value)}>
        <option value="sent">{metricLabels.sent}</option>
        <option value="delivered">{metricLabels.delivered}</option>
        <option value="opened">Open rate (estimate)</option>
        <option value="clicked">Click rate (estimate)</option>
        <option value="replied">Reply rate</option>
        {rows.every(row=>row.workflow)&&<option value="completion">Completion rate</option>}
      </select></label>
    </div>
    {values.map(row=><div className="ra-bar" key={row.id}>
      <span>{row.name}</span>
      <div aria-hidden="true"><i style={{width:(row.amount||0)/ceiling*100+'%'}}/></div>
      <b>{row.amount===null?'N/A':row.amount+(percent?'%':'')}</b>
    </div>)}
  </section>;
}
