'use client'
import * as React from 'react'
import {fields,areas,labels,local,num,weekdays,summary,type Form,type Car} from '@/packages/mobile-foundation/src/energyPlan'
import {useEnergyPlan} from '@/packages/mobile-foundation/src/useEnergyPlan'
import {requestPlan} from './plan-action'

export function Plan({account,cars}:{account:string;cars:Car[]}){
 const [chosen,setChosen]=React.useState('')
 const vehicle=cars.find(c=>c.id===chosen)?.id??cars[0]?.id
 if(!vehicle)return null
 return <details className="rounded-2xl border border-white/20 p-5">
  <summary className="cursor-pointer font-semibold">Smartladdning · Planera din avresa</summary>
  <p className="my-3">Laddförslag från nu, svensk tid. Du styr själv laddningen. Hämta schemat innan du ändrar det.</p>
  <label>Bil <select className="rounded bg-neutral-900 p-3" value={vehicle} onChange={e=>setChosen(e.target.value)}>
   {cars.map(c=><option key={c.id} value={c.id}>{c.plate}</option>)}</select></label>
  <Editor account={account} vehicle={vehicle} key={account+vehicle}/>
 </details>
}
const style='min-h-11 rounded-lg border border-white/25 bg-neutral-900 px-3 py-2'
function Editor({account,vehicle}:{account:string;vehicle:string}){
 const {form:f,change,toggle,run,busy,plan:p,message,actions}=useEnergyPlan(React,account,vehicle,requestPlan)
 return <>
 <fieldset disabled={busy} className="mt-4 grid gap-4">
  <div className="flex flex-wrap gap-2">{weekdays.map((day,i)=>
   <button type="button" className={style+' aria-pressed:border-teal-300 aria-pressed:text-teal-300'} key={day} aria-pressed={f.days.includes(i+1)} onClick={()=>toggle(i+1)}>{day}</button>)}</div>
  <div className="grid gap-3 sm:grid-cols-2">
   <label className="grid gap-1">Måltyp<select className={style} value={f.unit} onChange={e=>change({unit:e.target.value as Form['unit'],amount:''})}>
    <option value="kWh">Lägg till kWh</option><option value="%">Nå batterinivå i %</option></select></label>
   <label className="grid gap-1">Prisunderlag<select className={style} value={f.kind} onChange={e=>change({kind:e.target.value as Form['kind']})}>
    {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
   {f.kind==='spot'&&<label className="grid gap-1">Elområde<select className={style} value={f.area} onChange={e=>change({area:e.target.value})}>{areas.map(a=><option key={a}>{a}</option>)}</select></label>}
   {fields(f).map(([k,label])=><label key={k} className="grid gap-1">{label}
    <input className={style} type={k==='departure'||k==='once'?'time':'text'} value={String(f[k])} onChange={e=>change({[k]:e.target.value})}/></label>)}
  </div>
  <div className="flex flex-wrap gap-2">{actions.map(([key,label])=><button type="button" key={key} className={style} onClick={()=>{if(key!=='clear'||confirm('Rensa bilens veckoschema?'))void run(key)}}>{label}</button>)}</div>
 </fieldset>
 <div role="status" className="my-3">{busy?'Hämtar…':message}</div>
 {p&&<section>
  {summary(p,f).map((s,i)=><p key={i} className={i?'':'text-xl font-semibold text-teal-300'}>{s}</p>)}
  <p className="my-2">Beräknad energi per kvart · konstant effekt</p>
  <div className="flex h-24 items-end gap-px overflow-x-auto" aria-hidden>{p.slots.map(s=>
   <div key={s.from} className="min-w-1 flex-1 bg-teal-300" style={{height:Math.max(1,400*s.kwh/Number(f.kw))+'%'}} title={local(s.from)+' · '+num(s.kwh)+' kWh'}/>)}</div>
  <div className="max-h-72 overflow-auto"><table className="w-full text-right text-sm"><thead><tr><th className="text-left">Start</th><th>kWh</th><th>öre/kWh</th><th>kr</th></tr></thead>
  <tbody>{p.slots.map(s=><tr key={s.from}><td className="text-left">{local(s.from)}</td><td>{num(s.kwh)}</td><td>{s.ore===null?'—':num(s.ore)}</td><td>{s.cost===null?s.kwh?'—':'0':num(s.cost)}</td></tr>)}</tbody></table></div>
 </section>}
 </>
}
