'use client';

import { useId, useState } from 'react';
import { metricLabels, type Point, type Report } from '@/lib/management/report-model';

const charts = {
  Delivery:['sent','delivered','bounced','failed','rejected'],
  Engagement:['opened','clicked','replied','unsubscribed','complained'],
  'First signals':['delivered','opened','clicked','bounced','replied','unsubscribed','complained','rejected'],
  Executions:['enrolled','completed','errors','cancelled'],
} as const;
const colours=['#5146d8','#08958b','#dd6b36','#be3977','#3e76b4','#7457ab','#b84938','#34435e'];
type Mode=keyof typeof charts;
const fmt=(value:string)=>new Date(value+'T00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});

export function ReportTrend({trend,activity,automation}:{trend:Point[];activity:Report['activity'];automation:boolean}) {
  const [mode,setMode]=useState<Mode>(automation?'Executions':'Delivery');
  const [position,setPosition]=useState<number|null>(null);
  const [muted,setMuted]=useState<string[]>([]);
  const uid=useId();
  const points=mode==='First signals'?activity:trend;
  const series=charts[mode];
  const highest=Math.max(...points.map(p=>Math.max(...series.map(k=>muted.includes(k)?0:p[k]))));
  const ceiling=Math.max(4,Math.ceil(highest/4)*4);
  const x=(i:number)=>points.length===1?422:54+i*740/(points.length-1);
  const y=(n:number)=>210-n*186/ceiling;
  const current=position===null?null:points[position];
  const explain=mode==='First signals'?'First recorded observation per message in this send cohort, by event date. Later events can fall outside the plot.':
    mode==='Executions'?'Current run outcomes by enrolment date.':mode==='Engagement'?'Unique messages by send date. Opens and clicks can include automated activity.':
    'Messages by UTC send date. Unsent jobs use their last status change.';
  return <section className="rf-dash-panel ra-trend" aria-label="Performance trend">
    <div className="ra-line"><div><h2>Performance over time</h2><p>{explain}</p></div>
      <div className="ra-segment">{(Object.keys(charts) as Mode[]).map(name=>
        (automation||name!=='Executions')&&<button key={name} aria-pressed={mode===name}
          onClick={()=>{setMode(name);setMuted([]);setPosition(null);}}>{name}</button>)}</div>
    </div>
    <div className="ra-legend">{series.map((key,i)=><button key={key} aria-pressed={!muted.includes(key)}
      onClick={()=>setMuted(muted.includes(key)?muted.filter(other=>other!==key):[...muted,key])}>
      <i style={{background:colours[i]}}/>{metricLabels[key]}</button>)}</div>
    {highest===0?<p className="ra-empty" role="status">{muted.length===series.length?'Choose a series to show it.':'No matching activity in this period.'}</p>:
      <div className="ra-plot" onMouseLeave={()=>setPosition(null)}>
        <svg viewBox="0 0 840 250" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id={uid} x2="0" y2="1"><stop stopColor="#6255ef" stopOpacity=".16"/><stop offset="1" stopColor="#6255ef" stopOpacity=".01"/></linearGradient></defs>
          {[0,1,2,3,4].map(i=><g key={i}><line x1="54" x2="794" y1={y(i*ceiling/4)} y2={y(i*ceiling/4)} stroke="#dde4ee" strokeDasharray="3 4"/>
            <text x="45" y={y(i*ceiling/4)+4} textAnchor="end">{(i*ceiling/4).toLocaleString('en',{notation:'compact'})}</text></g>)}
          {series.map((key,i)=>{
            if(muted.includes(key))return null;
            const path=points.map((p,n)=>(n?'L':'M')+x(n)+' '+y(p[key])).join(' ');
            return <g key={key}>
              {!i&&<path d={path+' L'+x(points.length-1)+' 210 L'+x(0)+' 210 Z'} fill={'url(#'+uid+')'}/>}
              <path d={path} fill="none" stroke={colours[i]} strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
              {points.map((p,n)=>points.length<17||position===n?<circle key={p.date} cx={x(n)} cy={y(p[key])} r={position===n?5:3} fill={colours[i]} stroke="white"/>:null)}
            </g>;
          })}
          {position!==null&&<line x1={x(position)} x2={x(position)} y1="15" y2="211" stroke="#64748b" strokeDasharray="4 4"/>}
          {points.map((p,i)=>i%Math.ceil(points.length/6)===0?<text x={x(i)} key={p.date} y="237" textAnchor="middle">{fmt(p.date)}</text>:null)}
        </svg>
        <input type="range" min={0} max={points.length-1} value={position??0}
          aria-label="Inspect dates with arrow keys" aria-valuetext={points[position??0].date}
          onFocus={()=>setPosition(position??0)} onBlur={()=>setPosition(null)} onChange={e=>setPosition(Number(e.target.value))}
          onPointerMove={e=>{
            const rect=e.currentTarget.getBoundingClientRect();
            setPosition(Math.round(Math.min(1,Math.max(0,(e.clientX-rect.left)/rect.width))*(points.length-1)));
          }}/>
        {current && position!==null && <div className="ra-tip" role="status" style={{left:x(position)/8.4+'%',transform:position>points.length/2?'translateX(-100%)':undefined}}>
          <strong>{current.date}</strong>
          {series.map((key,i)=>!muted.includes(key)&&<div key={key}><i style={{background:colours[i]}}/>{metricLabels[key]} <b>{current[key]}</b></div>)}
        </div>}
      </div>}
    <details><summary>View chart data</summary><div className="rf-dash-table-scroll ra-data"><table>
      <caption>{mode} in UTC</caption><thead><tr><th scope="col">Period begins</th>{series.map(key=><th scope="col" key={key}>{metricLabels[key]}</th>)}</tr></thead>
      <tbody>{points.map(point=><tr key={point.date}><th scope="row">{point.date}</th>{series.map(key=><td key={key}>{point[key]}</td>)}</tr>)}</tbody>
    </table></div></details>
  </section>;
}
