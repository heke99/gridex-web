'use client'
import * as React from 'react'
import {fieldError,series,forecastView,type Period,type Metric,fields,areas,labels,local,num,weekdays,summary,type Form,type Car} from '@/packages/mobile-foundation/src/energyPlan'
import {useFamilySharing,useVehicleChoice,useDeparture,phaseOptions,inverterOptions,batteryTrials,useBatterySites,useBatteryPreview,useEnergyPlan} from '@/packages/mobile-foundation/src/useEnergyPlan'
import {requestPlan} from './plan-action'

export function Plan({account,cars,nextOnly,family}:{family?:boolean;account:string;cars:Car[];nextOnly?:boolean}){
 const [dirty,setDirty]=React.useState(false)
 React.useEffect(()=>{
   if(!dirty)return
   const leave=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
   const link=(event:MouseEvent)=>{
     if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
     const target=event.target instanceof Element?event.target.closest('a[href]'):null
     if(target instanceof HTMLAnchorElement&&target.target!=='_blank'&&target.href!==location.href&&
       !confirm('Lämna sidan och förlora osparade ändringar?')){
       event.preventDefault()
       event.stopPropagation()
     }
   }
   window.addEventListener('beforeunload',leave)
   document.addEventListener('click',link,true)
   return ()=>{window.removeEventListener('beforeunload',leave);document.removeEventListener('click',link,true)}
 },[dirty])
 const {vehicle,choose}=useVehicleChoice(React,account,cars,!!nextOnly,true)
 if(nextOnly)return <section className="grid gap-3 rounded-xl border border-white/20 p-4">
   <h2>Nästa avresa för tilldelad bil</h2>
   {!cars.length&&<p>Ingen bil är tilldelad.</p>}
   {cars.map(car=><Departure key={account+car.id} account={account} car={car}/>)}
 </section>
 if(!cars.length)return <p>Lägg till en bil för att planera laddning manuellt.</p>
 return <details className="min-w-0 [overflow-wrap:anywhere] rounded-2xl border border-white/20 p-3 sm:p-5">
  <summary className="cursor-pointer font-semibold">Smartladdning · Planera din avresa</summary>
  <p className="my-3">Laddförslag från nu, svensk tid. Du styr själv laddningen. Hämta schemat innan du ändrar det.</p>
  <label>Bil <select className="max-w-full rounded bg-neutral-900 p-3" value={vehicle} onChange={e=>{if(!dirty||confirm('Byta bil och lämna osparade ändringar?'))choose(e.target.value)}}>
   <option value="">Välj bil</option>
   {cars.map(c=><option key={c.id} value={c.id}>{c.plate}</option>)}</select></label>
  {vehicle&&<Editor onDirty={setDirty} account={account} vehicle={vehicle} key={account+vehicle}/>}
  {family&&vehicle&&<FamilySharing owner={{account,vehicle}} key={'family'+account+vehicle}/>}
 </details>
}
const style='aria-pressed:underline aria-pressed:underline-offset-4 min-w-0 max-w-full whitespace-normal break-words min-h-11 rounded-lg border border-white/25 bg-neutral-900 px-3 py-2'
function Editor({account,vehicle,onDirty}:{account:string;vehicle:string;onDirty:(value:boolean)=>void}){
 const [metric,setMetric]=React.useState<Metric>("kwh")
 const {dirty,planningSites,unavailableSite,location,locations,historyPage,groups,addGroup,removeGroup,toggleExtra,groupError,preferences,noticeMessage,periodReport,form:f,change,toggle,run,busy,plan:p,message,actions,validate}=useEnergyPlan(React,account,vehicle,requestPlan)
 React.useEffect(()=>{onDirty(dirty);return ()=>onDirty(false)},[dirty,onDirty])
 const [measuredMetric,setMeasuredMetric]=React.useState<Metric>('kwh')
 const [quarter,setQuarter]=React.useState<number|null>(null)
 const measured=periodReport?.graph(measuredMetric)
 const selectedQuarter=measured?.points.findIndex(pt=>pt.key===quarter)??-1
 const [period,setPeriod]=React.useState<Period>('all')
 const [selected,setSelected]=React.useState('')
 const [focus,setFocus]=React.useState<number|null>(null)
 const periods={all:'Hela förslaget',day:'Dygn',month:'Månad'}
 const graph=p?forecastView(p,period,selected,metric,focus,f):null
 const inputs=(keys:(keyof Form)[])=>fields(f).filter(([k])=>keys.includes(k)).map(([k,label])=><label key={k} className="grid min-w-0 gap-1">{label}
    <input className={style} type={k==='departure'||k==='extraDeparture'||k==='once'?'time':'text'} value={String(f[k]??'')} onChange={e=>change({[k]:e.target.value})}/>{validate&&<span role="alert">{fieldError(f,k)}</span>}</label>)
 return <>
 <fieldset disabled={busy} className="mt-4 grid min-w-0 grid-cols-1 gap-4">
  {planningSites&&<fieldset className="grid min-w-0 grid-cols-1 gap-2"><legend>Plats för veckoschemat</legend>
   {unavailableSite&&<p role="alert">Den sparade kopplingen är inte längre tillgänglig. Hämta på nytt eller välj en annan plats.</p>}
   {planningSites.map(s=><button type="button" className={style+' aria-pressed:border-teal-300'} key={s.id}
     aria-pressed={s.selected} onClick={s.choose}>{s.label}</button>)}</fieldset>}
  <div className="flex flex-wrap gap-2">{weekdays.map((day,i)=>
   <button type="button" className={style+' aria-pressed:border-teal-300 aria-pressed:text-teal-300'} key={day} aria-pressed={f.days.includes(i+1)} onClick={()=>toggle(i+1)}>{day}</button>)}</div>
  <div className="flex flex-wrap gap-2"><button type="button" className={style} onClick={()=>change({days:[1,2,3,4,5]})}>Vardagar</button>
   <button type="button" className={style} onClick={()=>change({days:[6,7]})}>Helg</button>
   {!f.days.length&&<span role="alert">Välj minst en veckodag.</span>}</div>
  <div className="grid gap-3 sm:grid-cols-2">
  {inputs(['departure','once'])}
   <label className="grid min-w-0 gap-1">Måltyp<select className={style} value={f.unit} onChange={e=>change({unit:e.target.value as Form['unit'],amount:'',extraAmount:'',minSoc:''})}>
    <option value="kWh">Lägg till kWh</option><option value="%">Nå batterinivå i %</option></select></label>
  {inputs(['amount','capacity','efficiency','soc','kw'])}
   <label className="grid min-w-0 gap-1">Prisunderlag<select className={style} value={f.kind} onChange={e=>change({kind:e.target.value as Form['kind']})}>
    {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
   {f.kind==='spot'&&<label className="grid min-w-0 gap-1">Elområde<select className={style} value={f.area} onChange={e=>change({area:e.target.value})}>{areas.map(a=><option key={a}>{a}</option>)}</select></label>}
   {inputs(['ore'])}
  </div>
  {groups&&<div className="grid gap-2">
    {inputs(['minSoc'])}
    <label className="grid min-w-0 gap-1">Prioritet i planeringen<select className={style} value={f.priority??'2'} onChange={e=>change({priority:e.target.value})}>
      <option value="1">1 · låg</option><option value="2">2 · normal</option><option value="3">3 · hög</option></select></label>
    <p>Hög prioritet kan ge andra bilar längre väntetid vid delad effekt. Det manuella förslaget räknar bara på din bil.</p>
   </div>}
  {groups&&(f.extraDays?<fieldset className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-white/25 p-3">
    <legend>Andra daggruppen</legend>
    <p>Effekt, pris och måltyp är gemensamma. Bara nästa gång gäller nästa schemalagda dag och den daggruppens mål.</p>
    <div className="flex flex-wrap gap-2">{weekdays.map((day,i)=><button key={day} type="button"
      aria-label={'Andra gruppen '+day} aria-pressed={f.extraDays?.includes(i+1)}
      className={style+' aria-pressed:border-teal-300 aria-pressed:text-teal-300'} onClick={()=>toggleExtra(i+1)}>{day}</button>)}</div>
    {groupError&&<p role="alert">{groupError}</p>}
    {inputs(['extraDeparture','extraAmount'])}
    <label><input type="checkbox" checked={f.extraEnabled} onChange={e=>change({extraEnabled:e.target.checked})}/> Använd andra gruppen</label>
    <button type="button" className={style} onClick={()=>{if(confirm('Ta bort andra daggruppen när du sparar?'))removeGroup()}}>Ta bort andra gruppen</button>
  </fieldset>:<button type="button" className={style} onClick={addGroup}>Lägg till en daggrupp</button>)}
  <div className="flex flex-wrap gap-2">{actions.map(([key,label])=><button type="button" key={key} className={style} onClick={()=>{if(key!=='clear'||confirm('Rensa bilens veckoschema?'))void run(key)}}>{label}</button>)}</div>
 </fieldset>
 <div role="status" className="my-3">{busy?'Hämtar…':message}</div>
 {preferences.length>0&&<fieldset disabled={busy} className="min-w-0"><legend>Lokala testaviseringar för denna schemaversion</legend>
  {preferences.map(item=><label key={item.label} className="block p-2"><input type="checkbox" checked={item.active} onChange={item.toggle}/> {item.label}</label>)}
  <p>{noticeMessage}</p>
 </fieldset>}
 {locations.length>0&&<fieldset disabled={busy} className="my-3 flex flex-wrap gap-2">
  <legend>Välj plats och uttag för avslutade provpass</legend>
  {locations.map(site=><button type="button" key={site.id} className={style} aria-pressed={location?.id===site.id}
   onClick={()=>{setQuarter(null);void historyPage(undefined,site)}}>{site.label}</button>)}
 </fieldset>}
 {location&&<p>Visar mätvärden för {location.label}</p>}
 {periodReport&&measured&&<section className="grid gap-3">
  <h3 className="font-semibold">{periodReport.title}</h3>
  <p>{periodReport.total}</p>
  {periodReport.months.map(m=><p key={m}>{m}</p>)}
  <div className="flex flex-wrap gap-2">{periodReport.choices.map(({label,selection})=><button type="button" disabled={busy} className={style} key={label}
    onClick={()=>{setQuarter(null);void historyPage(selection)}}>{label}</button>)}</div>
  <label>Uppmätt per kvart <select className={style} value={measuredMetric} onChange={e=>setMeasuredMetric(e.target.value as Metric)}>
   {Object.entries(series).map(([key,label])=><option key={key} value={key}>{label}</option>)}
  </select></label>
  <p>Syntetiska boxvärden och provpriser inklusive moms och påslag. Grått anger en lucka.</p>
  <div className="overflow-x-auto">
   <div className="relative flex h-32 gap-1" style={{minWidth:measured.points.length*112}}>
    <div className="absolute inset-x-0 border-t border-white/50" style={{bottom:measured.baseline+'%'}}/>
    {measured.points.map((pt,i)=><button key={pt.key} type="button" aria-label={periodReport.rows[i]} aria-pressed={quarter===pt.key}
      onClick={()=>setQuarter(pt.key)} className="relative min-w-11 flex-1 aria-pressed:outline" title={pt.label}>
      <span data-sign={pt.missing?'unknown':pt.negative?'negative':'positive'} className={'absolute inset-x-0 '+(pt.missing?'bg-white/10':pt.negative?'bg-amber-400':'bg-teal-300')}
       style={{height:(pt.missing?100:pt.height)+'%',bottom:(pt.missing?0:pt.bottom)+'%'}}/>
    </button>)}
   </div>
   <div className="flex gap-1 text-center text-sm" style={{minWidth:measured.points.length*112}}>
    {measured.points.map(pt=><div className="flex-1" key={pt.key}>{pt.label}</div>)}
   </div>
  </div>
  <p role="status">{selectedQuarter<0?'Välj en uppmätt kvart.':periodReport.rows[selectedQuarter]}</p>
  <details><summary>Visa mätvärden och priser</summary>
   <div className="overflow-x-auto"><table className="w-full text-left text-sm">
    <thead><tr>{['Intervall','Energi','Pris','Kostnad','Mätkvalitet'].map(column=><th key={column} scope="col" className="p-2">{column}</th>)}</tr></thead>
    <tbody>{periodReport.cells.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j} className="p-2">{cell}</td>)}</tr>)}</tbody>
   </table></div>
  </details>
 </section>}
 {p&&graph&&<section>
  {summary(p,f).map((s,i)=><p key={i} className={i?'':'text-xl font-semibold text-teal-300'}>{s}</p>)}
  <div className="my-3 flex flex-wrap gap-2">
   {Object.entries(periods).map(([key,label])=><button type="button" className={style} key={key} aria-pressed={period===key} onClick={()=>{setPeriod(key as Period);setSelected('');setFocus(null)}}>{label}</button>)}
   {period!=='all'&&<select aria-label="Välj period" className={style} value={graph.active} onChange={e=>{setFocus(null);setSelected(e.target.value)}}>{graph.keys.map(k=><option key={k}>{k}</option>)}</select>}
  </div>
  <p>{graph.caption}</p>
  <p role="status">{graph.selected??'Välj en kvart för pris och energimängd.'}</p>
  <label className="my-3 flex flex-wrap items-center gap-3">Graf per kvart
   <select className={style} value={metric} onChange={e=>setMetric(e.target.value as Metric)}>
    {Object.entries(series).map(([v,label])=><option key={v} value={v}>{label}</option>)}
   </select>
  </label>
  {graph.slots.length>8&&<label className="my-3 grid min-w-0 gap-1">Gå till kvart
   <select className={style} value={graph.selected?String(focus):''} onChange={event=>setFocus(event.target.value?Number(event.target.value):null)}>
    <option value="">Välj tid</option>
    {graph.slots.map(s=><option key={s.from} value={s.from}>{local(s.from)} · {num(s.kwh)} kWh</option>)}
   </select>
  </label>}
  <div className="overflow-x-auto">
   <div className="relative flex h-32 gap-px" style={{minWidth:graph.points.length*28}}>
    <div className="absolute inset-x-0 border-t border-white/50" style={{bottom:graph.baseline+'%'}}/>
    {graph.points.map((pt,i)=><button type="button" aria-label={graph.detail(graph.slots[i])} aria-pressed={focus===pt.key} onClick={()=>setFocus(pt.key)} key={pt.key} className="relative flex-1 aria-pressed:outline aria-pressed:-outline-offset-2" title={pt.label}>
     <span data-sign={pt.missing?'unknown':pt.negative?'negative':'positive'}
      className={'absolute inset-x-0 '+(pt.missing?'bg-white/10':pt.negative?'bg-amber-400':'bg-teal-300')}
      style={{height:(pt.missing?100:pt.height)+'%',bottom:(pt.missing?0:pt.bottom)+'%'}}/>
    </button>)}
   </div>
  </div>
  <p className="my-2 text-sm">Från {local(graph.slots[0].from)} till {local(graph.slots[graph.slots.length-1].to)} · {p.shared?'delad effekt kan variera':'konstant effekt under laddning'}. Grått visar saknat värde.</p>
  <div className="max-h-72 overflow-auto"><table className="w-full whitespace-nowrap border-separate border-spacing-x-3 text-right text-sm tabular-nums"><thead><tr><th className="text-left">Start</th><th>kWh</th><th>öre/kWh</th><th>kr</th></tr></thead>
  <tbody>{graph.slots.map(s=><tr key={s.from}><td className="text-left">{local(s.from)} – {local(s.to)}</td><td>{num(s.kwh)}</td><td>{s.ore===null?'—':num(s.ore)}</td><td>{s.cost===null?s.kwh?'—':'0':num(s.cost)}</td></tr>)}</tbody></table></div>
 </section>}
 </>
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

function Departure({account,car}:{account:string;car:Car}){
 const {read,message,busy}=useDeparture(React,account,car.id,requestPlan)
 return <div><button className={style} type="button" disabled={busy} onClick={read}>Visa nästa avresa · {car.plate}</button>
  <p role="status">{message}</p></div>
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
