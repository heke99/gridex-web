'use client'
import * as React from 'react'
import {fieldError,series,forecastView,type Period,type Metric,fields,areas,labels,local,num,weekdays,summary,type Form,type Car,type PlanCall} from '../mobile-foundation/src/energyPlan'
import {useVehicleChoice,useDeparture,useEnergyPlan} from '../mobile-foundation/src/useEnergyPlan'

type VehiclePlanProps = {
 account:string
 cars:Car[]
 nextOnly?:boolean
 call:PlanCall
 renderFamily?:(owner:{account:string;vehicle:string})=>React.ReactNode
}

export function VehiclePlan({account,cars,nextOnly,call,renderFamily}:VehiclePlanProps){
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
   {cars.map(car=><Departure call={call} key={account+car.id} account={account} car={car}/>)}
 </section>
 if(!cars.length)return <p>Lägg till en bil för att planera laddning manuellt.</p>
 return <details className="min-w-0 [overflow-wrap:anywhere] rounded-2xl border border-white/20 p-3 sm:p-5">
  <summary className="cursor-pointer font-semibold">Smartladdning · Planera din avresa</summary>
  <p className="my-3">Laddförslag från nu, svensk tid. Du styr själv laddningen. Hämta schemat innan du ändrar det.</p>
  <label>Bil <select className="max-w-full rounded bg-neutral-900 p-3" value={vehicle} onChange={e=>{if(!dirty||confirm('Byta bil och lämna osparade ändringar?'))choose(e.target.value)}}>
   <option value="">Välj bil</option>
   {cars.map(c=><option key={c.id} value={c.id}>{c.plate}</option>)}</select></label>
  {vehicle&&<Editor call={call} onDirty={setDirty} account={account} vehicle={vehicle} key={account+vehicle}/>}
  {vehicle&&renderFamily?.({account,vehicle})}
 </details>
}
export const vehicleControlStyle='aria-pressed:underline aria-pressed:underline-offset-4 min-w-0 max-w-full whitespace-normal break-words min-h-11 rounded-lg border border-white/25 bg-neutral-900 px-3 py-2'
function Editor({account,vehicle,onDirty,call}:{call:PlanCall;account:string;vehicle:string;onDirty:(value:boolean)=>void}){
 const [metric,setMetric]=React.useState<Metric>("kwh")
 const {dirty,planningSites,unavailableSite,location,locations,historyPage,groups,addGroup,removeGroup,toggleExtra,groupError,preferences,noticeMessage,periodReport,form:f,change,toggle,run,busy,plan:p,message,actions,validate}=useEnergyPlan(React,account,vehicle,call)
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
 const chartArea=React.useRef<HTMLDivElement>(null)
 const tableArea=React.useRef<HTMLDivElement>(null)
 React.useEffect(()=>{
   // Keep the selected quarter visible without moving the page or keyboard focus.
   const bar=chartArea.current?.querySelector('button[aria-pressed=true]')
   const row=tableArea.current?.querySelector('tr[aria-current=true]')
   if(bar&&chartArea.current){
     const area=chartArea.current.getBoundingClientRect(), selectedBar=bar.getBoundingClientRect()
     chartArea.current.scrollLeft+=selectedBar.left-area.left+(selectedBar.width-area.width)/2
   }
   if(row&&tableArea.current){
     const area=tableArea.current.getBoundingClientRect(), selectedRow=row.getBoundingClientRect()
     tableArea.current.scrollTop+=selectedRow.top-area.top+(selectedRow.height-area.height)/2
   }
 },[focus,p,period,selected])
 const inputs=(keys:(keyof Form)[])=>fields(f).filter(([k])=>keys.includes(k)).map(([k,label])=><label key={k} className="grid min-w-0 gap-1">{label}
    <input className={vehicleControlStyle} type={k==='departure'||k==='extraDeparture'||k==='once'?'time':'text'} value={String(f[k]??'')} onChange={e=>change({[k]:e.target.value})}/>{validate&&<span role="alert">{fieldError(f,k)}</span>}</label>)
 return <>
 <fieldset disabled={busy} className="mt-4 grid min-w-0 grid-cols-1 gap-4">
  {planningSites&&<fieldset className="grid min-w-0 grid-cols-1 gap-2"><legend>Plats för veckoschemat</legend>
   {unavailableSite&&<p role="alert">Den sparade kopplingen är inte längre tillgänglig. Hämta på nytt eller välj en annan plats.</p>}
   {planningSites.map(s=><button type="button" className={vehicleControlStyle+' aria-pressed:border-teal-300'} key={s.id}
     aria-pressed={s.selected} onClick={s.choose}>{s.label}</button>)}</fieldset>}
  <div className="flex flex-wrap gap-2">{weekdays.map((day,i)=>
   <button type="button" className={vehicleControlStyle+' aria-pressed:border-teal-300 aria-pressed:text-teal-300'} key={day} aria-pressed={f.days.includes(i+1)} onClick={()=>toggle(i+1)}>{day}</button>)}</div>
  <div className="flex flex-wrap gap-2"><button type="button" className={vehicleControlStyle} onClick={()=>change({days:[1,2,3,4,5]})}>Vardagar</button>
   <button type="button" className={vehicleControlStyle} onClick={()=>change({days:[6,7]})}>Helg</button>
   {!f.days.length&&<span role="alert">Välj minst en veckodag.</span>}</div>
  <div className="grid gap-3 sm:grid-cols-2">
  {inputs(['departure','once'])}
   <label className="grid min-w-0 gap-1">Måltyp<select className={vehicleControlStyle} value={f.unit} onChange={e=>change({unit:e.target.value as Form['unit'],amount:'',extraAmount:'',minSoc:''})}>
    <option value="kWh">Lägg till kWh</option><option value="%">Nå batterinivå i %</option></select></label>
  {inputs(['amount','capacity','efficiency','soc','kw'])}
   <label className="grid min-w-0 gap-1">Prisunderlag<select className={vehicleControlStyle} value={f.kind} onChange={e=>change({kind:e.target.value as Form['kind']})}>
    {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
   {f.kind==='spot'&&<label className="grid min-w-0 gap-1">Elområde<select className={vehicleControlStyle} value={f.area} onChange={e=>change({area:e.target.value})}>{areas.map(a=><option key={a}>{a}</option>)}</select></label>}
   {inputs(['ore'])}
  </div>
  {groups&&<div className="grid gap-2">
    {inputs(['minSoc'])}
    <label className="grid min-w-0 gap-1">Prioritet i planeringen<select className={vehicleControlStyle} value={f.priority??'2'} onChange={e=>change({priority:e.target.value})}>
      <option value="1">1 · låg</option><option value="2">2 · normal</option><option value="3">3 · hög</option></select></label>
    <p>Hög prioritet kan ge andra bilar längre väntetid vid delad effekt. Det manuella förslaget räknar bara på din bil.</p>
   </div>}
  {groups&&(f.extraDays?<fieldset className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-white/25 p-3">
    <legend>Andra daggruppen</legend>
    <p>Effekt, pris och måltyp är gemensamma. Bara nästa gång gäller nästa schemalagda dag och den daggruppens mål.</p>
    <div className="flex flex-wrap gap-2">{weekdays.map((day,i)=><button key={day} type="button"
      aria-label={'Andra gruppen '+day} aria-pressed={f.extraDays?.includes(i+1)}
      className={vehicleControlStyle+' aria-pressed:border-teal-300 aria-pressed:text-teal-300'} onClick={()=>toggleExtra(i+1)}>{day}</button>)}</div>
    {groupError&&<p role="alert">{groupError}</p>}
    {inputs(['extraDeparture','extraAmount'])}
    <label><input type="checkbox" checked={f.extraEnabled} onChange={e=>change({extraEnabled:e.target.checked})}/> Använd andra gruppen</label>
    <button type="button" className={vehicleControlStyle} onClick={()=>{if(confirm('Ta bort andra daggruppen när du sparar?'))removeGroup()}}>Ta bort andra gruppen</button>
  </fieldset>:<button type="button" className={vehicleControlStyle} onClick={addGroup}>Lägg till en daggrupp</button>)}
  <div className="flex flex-wrap gap-2">{actions.map(([key,label])=><button type="button" key={key} className={vehicleControlStyle} onClick={()=>{if(key!=='clear'||confirm('Rensa bilens veckoschema?'))void run(key)}}>{label}</button>)}</div>
 </fieldset>
 <div role="status" className="my-3">{busy?'Hämtar…':message}</div>
 {preferences.length>0&&<fieldset disabled={busy} className="min-w-0"><legend>Lokala testaviseringar för denna schemaversion</legend>
  {preferences.map(item=><label key={item.label} className="block p-2"><input type="checkbox" checked={item.active} onChange={item.toggle}/> {item.label}</label>)}
  <p>{noticeMessage}</p>
 </fieldset>}
 {locations.length>0&&<fieldset disabled={busy} className="my-3 flex flex-wrap gap-2">
  <legend>Välj plats och uttag för avslutade provpass</legend>
  {locations.map(site=><button type="button" key={site.id} className={vehicleControlStyle} aria-pressed={location?.id===site.id}
   onClick={()=>{setQuarter(null);void historyPage(undefined,site)}}>{site.label}</button>)}
 </fieldset>}
 {location&&<p>Visar mätvärden för {location.label}</p>}
 {periodReport&&measured&&<section className="grid gap-3">
  <h3 className="font-semibold">{periodReport.title}</h3>
  <p>{periodReport.total}</p>
  {periodReport.months.map(m=><p key={m}>{m}</p>)}
  <div className="flex flex-wrap gap-2">{periodReport.choices.map(({label,selection})=><button type="button" disabled={busy} className={vehicleControlStyle} key={label}
    onClick={()=>{setQuarter(null);void historyPage(selection)}}>{label}</button>)}</div>
  <label>Uppmätt per kvart <select className={vehicleControlStyle} value={measuredMetric} onChange={e=>setMeasuredMetric(e.target.value as Metric)}>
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
   {Object.entries(periods).map(([key,label])=><button type="button" className={vehicleControlStyle} key={key} aria-pressed={period===key} onClick={()=>{setPeriod(key as Period);setSelected('');setFocus(null)}}>{label}</button>)}
   {period!=='all'&&<select aria-label="Välj period" className={vehicleControlStyle} value={graph.active} onChange={e=>{setFocus(null);setSelected(e.target.value)}}>{graph.keys.map(k=><option key={k}>{k}</option>)}</select>}
  </div>
  <p>{graph.caption}</p>
  <p role="status">{graph.selected??'Välj en kvart för pris och energimängd.'}</p>
  <label className="my-3 flex flex-wrap items-center gap-3">Graf per kvart
   <select className={vehicleControlStyle} value={metric} onChange={e=>setMetric(e.target.value as Metric)}>
    {Object.entries(series).map(([v,label])=><option key={v} value={v}>{label}</option>)}
   </select>
  </label>
  {graph.slots.length>8&&<label className="my-3 grid min-w-0 gap-1">Gå till kvart
   <select className={vehicleControlStyle} value={graph.selected?String(focus):''} onChange={event=>setFocus(event.target.value?Number(event.target.value):null)}>
    <option value="">Välj tid</option>
    {graph.slots.map(s=><option key={s.from} value={s.from}>{local(s.from)} · {num(s.kwh)} kWh</option>)}
   </select>
  </label>}
  <div ref={chartArea} className="overflow-x-auto">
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
  <div ref={tableArea} className="max-h-72 overflow-auto">
   <table className="w-full border-separate border-spacing-x-2 text-right text-sm tabular-nums sm:border-spacing-x-3">
    <caption className="pb-2 text-left">Energi och kostnad per prisintervall. Ett laddpass kan vara kortare än intervallet.</caption>
    <thead className="sticky top-0 bg-neutral-900"><tr>{['Intervall','kWh','öre/kWh','kr'].map((column,i)=>
      <th key={column} scope="col" className={i?'whitespace-nowrap':'text-left'}>{column}</th>)}</tr></thead>
    <tbody>{graph.slots.map(s=><tr key={s.from} aria-current={focus===s.from?'true':undefined}
      className="align-top even:bg-white/5 aria-[current=true]:font-semibold aria-[current=true]:text-teal-300">
      <td className="py-1 text-left [overflow-wrap:normal]">{local(s.from)} – {local(s.to)}</td>
      <td className="whitespace-nowrap py-1">{num(s.kwh)}</td>
      <td className="whitespace-nowrap py-1">{s.ore===null?'—':num(s.ore)}</td>
      <td className="whitespace-nowrap py-1">{s.cost===null?s.kwh?'—':'0':num(s.cost)}</td>
    </tr>)}</tbody>
   </table>
  </div>
 </section>}
 </>
}

function Departure({account,car,call}:{call:PlanCall;account:string;car:Car}){
 const {read,message,busy}=useDeparture(React,account,car.id,call)
 return <div><button className={vehicleControlStyle} type="button" disabled={busy} onClick={read}>Visa nästa avresa · {car.plate}</button>
  <p role="status">{message}</p></div>
}
