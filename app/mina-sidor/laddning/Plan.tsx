'use client'
import * as React from 'react'
import type {Car} from '@/packages/mobile-foundation/src/energyPlan'
import {useFamilySharing,phaseOptions,inverterOptions,batteryTrials,useBatterySites,useBatteryPreview} from '@/packages/mobile-foundation/src/useEnergyPlan'
import {VehiclePlan,vehicleControlStyle as style} from '@/packages/charging-optimizer/VehiclePlan'
import {requestPlan} from './plan-action'

export function Plan({account,cars,nextOnly,family}:{family?:boolean;account:string;cars:Car[];nextOnly?:boolean}){
 return <VehiclePlan account={account} cars={cars} nextOnly={nextOnly} call={requestPlan}
   renderFamily={family?owner=><FamilySharing key={'family'+owner.account+owner.vehicle} owner={owner}/>:undefined}/>
}

export function IndependentBattery(){
 const {sites,selected,select,status,load}=useBatterySites(React,requestPlan)
 return <section className="mb-6 grid gap-3">
  <button className={style} type="button" onClick={()=>void load()}>Hämta batteriplatser utan laddabonnemang</button>
  <p role="status">{status}</p>
  {sites.length>0&&<label>Plats för batteri <select className={style} value={selected} onChange={e=>select(e.target.value)}>
   <option value="">Välj plats</option>
   {sites.map(s=><option value={s.account} key={s.account}>{s.label}</option>)}
  </select></label>}
  {selected&&<Battery key={selected} account={selected} independent/>}
 </section>
}
export function Battery({account,independent=false}:{account:string;independent?:boolean}){
 const {values,change,message,calculate,phase,detailed,trialRows,fields:inputs}=useBatteryPreview(React,account,requestPlan,independent)
 return <details className="min-w-0 [overflow-wrap:anywhere] rounded-2xl border border-white/20 p-3 sm:p-5">
  <summary className="cursor-pointer font-semibold">Batteri och sol · manuell prognos</summary>
  <p className="my-3">Avstängt läge och egenanvändning gäller en kvart med oförändrad last. Ingen styrning. {detailed?'Ange bruttolast utan batteri och solproduktion var för sig.':'Fasgränser ingår inte.'}</p>
  <div className="mb-4 grid gap-3 sm:grid-cols-2">
   <label className="grid min-w-0 gap-1">Batteriets anslutning
    <select className={style} value={phase} onChange={e=>change('phase',e.target.value)}>
     {phaseOptions.map(option=><option key={option}>{option}</option>)}
    </select>
   </label>
   {detailed&&<label className="grid min-w-0 gap-1">Växelriktare
    <select className={style} value={values.inverter??''} onChange={e=>change('inverter',e.target.value)}>
     <option value="">Välj växelriktare</option>
     {inverterOptions.map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select>
   </label>}
  </div>
  <div className="grid gap-3 sm:grid-cols-2">{inputs.map(([key,label])=>
   <label key={key} className="grid min-w-0 gap-1">{label}<input className={style} inputMode="decimal" value={values[key]??''} onChange={e=>change(key,e.target.value)}/></label>)}</div>
  <div className="my-4 flex flex-wrap gap-3">{(['off','self'] as const).map(mode=>
    <button className={style} type="button" key={mode} onClick={()=>void calculate(mode)}>{mode==='off'?'Beräkna avstängt läge':'Beräkna egenanvändning'}</button>)}</div>
  {process.env.NEXT_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL==='true'&&<fieldset>
   <legend>Prisoptimering · syntetiska avtal</legend>
   {!detailed?<p>Välj batteriets fasanslutning för att prova prisoptimering.</p>:
    <div className="my-3 flex flex-wrap gap-3">{batteryTrials.map(([id,label])=>
     <button type="button" className={style} key={id} onClick={()=>void calculate('trial',id)}>Prova {label.toLowerCase()}</button>)}</div>}
  </fieldset>}
  <p role="status">{message}</p>
  {trialRows.length>0&&<ol className="mt-3 grid gap-2">{trialRows.map(row=><li key={row}>{row}</li>)}</ol>}
 </details>
}

export function FamilySharing({owner}:{owner?:{account:string;vehicle:string}}){
 const {code,setCode,status,busy,actions,rows}=useFamilySharing(React,requestPlan,owner)
 return <details className="my-4 rounded-xl border border-white/20 p-4">
  <summary className="cursor-pointer font-semibold">{owner?'Dela bilens avresetid':'Familj · ta emot avresetid'}</summary>
  <div className="mt-3 grid gap-3">
   <p>{owner?'Kontrollera koden direkt med mottagaren. Endast nästa avresetid delas i 24 timmar.':'Skapa en kod och ge den direkt till bilägaren. Efter godkännande kan du se nästa avresetid i 24 timmar. Du kan inte styra bilen.'}</p>
   {owner?<label>Mottagarkod <input className={style} value={code} disabled={busy} onChange={e=>setCode(e.target.value)} maxLength={36}/></label>
    :code&&<code className="select-all break-all">{code}</code>}
   {actions.map(([label,run])=><button type="button" className={style} key={label} disabled={busy} onClick={run}>{label}</button>)}
   <p role="status">{status}</p>
   {rows.map(row=><div key={row.id}><p>{row.label}</p>
    <button className={style} type="button" disabled={busy} onClick={row.revoke}>Avsluta delning {row.id.slice(0,8)}</button></div>)}
  </div>
 </details>
}
