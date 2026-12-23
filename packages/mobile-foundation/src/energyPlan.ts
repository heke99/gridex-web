export type PlanCall = (input:object,signal:AbortSignal)=>Promise<unknown>
export type Car={id:string;plate:string}
export type Form={
  priority?:string;minSoc?:string
  extraDays?:number[]; extraDeparture?:string; extraAmount?:string; extraEnabled?:boolean
  days:number[]; departure:string; kw:string; amount:string; unit:'%'|'kWh';
  capacity:string; efficiency:string; soc:string; once:string; area:string;
  kind:'spot'|'monthly'|'fixed'|'portfolio'|'unknown'; ore:string
}
export const initial:Form={days:[1,2,3,4,5],departure:'07:00',kw:'',amount:'',unit:'kWh',capacity:'',
  efficiency:'90',soc:'',once:'',area:'SE3',kind:'unknown',ore:''}
export const labels={spot:'Spotreferens',monthly:'Månadspris',fixed:'Fastpris',portfolio:'Portfölj',unknown:'Utan pris'}
export const weekdays=['Mån','Tis','Ons','Tor','Fre','Lör','Sön']
export const areas=['SE1','SE2','SE3','SE4']
const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',day:'numeric',month:'short',weekday:'short',hour:'2-digit',minute:'2-digit',timeZoneName:'short'})
export const local=(t:number)=>formatter.format(t)
const seconds=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',day:'numeric',month:'short',weekday:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short'})
const chargingTime=(t:number)=>t%60000===0?local(t):seconds.format(t)
export const num=(n:number)=>n.toLocaleString('sv-SE',{maximumFractionDigits:2})
export function fields(f:Form):[keyof Form,string][]{
 const list:[keyof Form,string][]=[['departure','Klar senast (TT:MM)'],['once','Bara nästa gång (TT:MM, valfritt)'],['amount','Mål ('+f.unit+')']]
 if(f.unit==='%')list.push(['capacity','Användbar kapacitet (kWh)'],['efficiency','Laddverkningsgrad (% · 90 är ett antagande)'],['soc','Batteri nu (%)'])
 if(!['spot','unknown'].includes(f.kind))list.push(['ore','Eget pris inkl. moms (öre/kWh)'])
 list.splice(list.findIndex(([k])=>k==='ore')<0?list.length:list.length-1,0,['kw','Tillgänglig effekt (kW)'])
 if(f.unit==='%')list.push(['minSoc','Lägsta nivå (% · valfritt)'])
 if(f.extraDays)list.push(['extraDeparture','Andra gruppens avresa (TT:MM)'],['extraAmount','Andra gruppens mål ('+f.unit+')'])
 return list
}
const time=/^([01]\d|2[0-3]):[0-5]\d$/
function value(s:string,min:number,max:number){
 const n=Number(s.replace(',','.'))
 if(!/^-?\d+([.,]\d+)?$/.test(s)||!(n>=min&&n<=max))throw Error('input')
 return n
}
export function groupPayload(f:Form){
 if(!f.extraDays)return null
 const days=f.extraDays
 if(!Array.isArray(days)||!days.length||new Set(days).size!==days.length||
    days.some(d=>!Number.isInteger(d)||d<1||d>7||f.days.includes(d))||
    typeof f.extraEnabled!=='boolean'||!time.test(f.extraDeparture??''))throw Error('input')
 return {days,departure:f.extraDeparture,enabled:f.extraEnabled,
   amount:value(f.extraAmount??'',Number.MIN_VALUE,f.unit==='%'?100:2000)}
}
export function groupOptions(f:Form){
 const extra=groupPayload(f)
 if(!/^[123]$/.test(f.priority??'2'))throw Error('input')
 const priority=Number(f.priority??2)
 const minimum=f.unit==='%'&&f.minSoc?value(f.minSoc,0,Math.min(value(f.amount,Number.MIN_VALUE,100),extra?.amount??100)):undefined
 return {extra,priority,...(minimum===undefined?{}:{minSoc:minimum})}
}
export function body(f:Form,preview:boolean){
 if(!['%','kWh'].includes(f.unit)||!Object.hasOwn(labels,f.kind)||(f.kind==='spot'&&!areas.includes(f.area))||new Set(f.days).size!==f.days.length||f.days.some(d=>!Number.isInteger(d)||d<1||d>7)||!time.test(f.departure)||!f.days.length||(preview&&f.once&&!time.test(f.once)))throw Error('input')
 const goal=f.unit==='%'?{unit:f.unit,amount:value(f.amount,Number.MIN_VALUE,100),capacity:value(f.capacity,Number.MIN_VALUE,2000),
  efficiency:value(f.efficiency,50,100)/100}:{unit:f.unit,amount:value(f.amount,Number.MIN_VALUE,2000)}
 const tariff=f.kind==='spot'?{kind:f.kind,area:f.area}:f.kind==='unknown'?{kind:f.kind}:{kind:f.kind,ore:value(f.ore,-10000,10000)}
 return {schedule:{days:f.days,departure:f.departure,kw:value(f.kw,Number.MIN_VALUE,1000),goal,tariff},
  ...(preview&&f.once?{once:f.once}:{}),...(preview&&f.unit==='%'&&f.soc!==''?{soc:value(f.soc,0,100)}:{})}
}
type Slot={from:number;to:number;ore:number|null;kwh:number;cost:number|null}
export type Preview={shared?:boolean;existingOverload?:boolean;minimum?:{percent:number;state:'unknown'|'shortfall'|'reachable'};ruleId?:'extra'|'primary';level?:{value:number;measuredAt:number};totals?:Record<string,{kwh:number;cost:number|null}>;validUntil?:number;createdAt?:number;required:number;complete:boolean;ready:number|null;deadline:number;earliest:number|null;missing:number;delivered:number;cost:number|null;projected:number|null;slots:Slot[]}
export function decode(data:unknown,account:string,vehicle:string,preview:boolean){
 if(!data||typeof data!=='object')throw Error()
 const x=data as Record<string,unknown>
 if(x.account!==account||x.vehicle!==vehicle)throw Error()
 if(x.siteConflict===true)throw Error('siteChanged')
 if(x.conflict===true)throw Error('version')
 if(preview){
  if(x.needsSoc===true)throw Error('soc')
  const p=data as Preview
  const optional=(n:number|null)=>n===null||Number.isFinite(n)
  if(x.execution!=='not_dispatched'||typeof p.complete!=='boolean'||![p.required,p.deadline,p.missing,p.delivered].every(Number.isFinite)||
    (p.shared===true?p.earliest!==null||typeof p.existingOverload!=='boolean':!Number.isFinite(p.earliest))||
    ![p.ready,p.projected,p.cost].every(optional)||!Array.isArray(p.slots)||!p.slots.length||p.slots.length>1350||
    !p.slots.every(s=>[s.from,s.to,s.kwh].every(Number.isFinite)&&s.to>s.from&&s.kwh>=0&&optional(s.cost)&&optional(s.ore)))throw Error()
  return {plan:p}
 }
 if(!Number.isSafeInteger(x.version)||(x.version as number)<0)throw Error()
 if(x.rule===undefined||x.rule!==null&&typeof x.rule!=='object')throw Error()
 const r=x.rule as ReturnType<typeof body>['schedule']|null
 const form:Form=r?{...initial,departure:r.departure,days:r.days,kw:String(r.kw),unit:r.goal.unit,amount:String(r.goal.amount),
  capacity:String(r.goal.capacity??''),efficiency:String(Number(((r.goal.efficiency??.9)*100).toPrecision(15))),kind:r.tariff.kind,
  area:r.tariff.area??'SE3',ore:String(r.tariff.ore??'')}:initial
 if(r){
  if(!Array.isArray(r.days)||!r.days.every(d=>Number.isInteger(d)&&d>=1&&d<=7)||!Object.prototype.hasOwnProperty.call(labels,form.kind)||
    !areas.includes(form.area)||!['%','kWh'].includes(form.unit))throw Error()
  if(Object.hasOwn(x,'extra')){
    if(x.priority!==undefined&&(typeof x.priority!=='number'||![1,2,3].includes(x.priority))||x.minSoc!=null&&(form.unit!=='%'||!Number.isFinite(x.minSoc)))throw Error()
    form.priority=String(x.priority??2)
    form.minSoc=String(x.minSoc??'')
  }
  if(x.extra!=null){
   const extra=x.extra as NonNullable<ReturnType<typeof groupPayload>>
   if(typeof extra.amount!=='number'||typeof extra.departure!=='string')throw Error()
   Object.assign(form,{extraDays:extra.days,extraDeparture:extra.departure,extraEnabled:extra.enabled,extraAmount:String(extra.amount)})
   if(!groupPayload(form))throw Error()
  }
  groupOptions(form)
  body(form,false)
 }
 return {form,groups:Object.hasOwn(x,'extra'),nextExtra:x.ruleId==='extra',version:x.version as number,extended:Object.hasOwn(x,'exception'),
  exception:!!x.exception,skipped:(x.exception as {skip?:boolean}|null)?.skip===true,deadline:typeof x.deadline==='number'?x.deadline:null}
}
export function summary(plan:Preview,form:Form){
 const min=plan.minimum
 const minimum=min&&plan.createdAt&&Number.isFinite(min.percent)&&min.percent===Number(form.minSoc?.replace(',','.'))?
   'Lägsta nivå '+num(min.percent)+' % · '+(min.state==='shortfall'?'hinns inte med vid angiven effekt':min.state==='reachable'?'beräknas nås':'kan inte bedömas'):''
 const first=plan.slots?.find(s=>s.kwh>0)
 // A price slot can be only partly used. Mirror the allocator's constant-power
 // duration, including when a cheaper later quarter is already full.
 const kw=Number(form.kw?.replace(',','.'))
 const windows:{from:number;to:number}[]=[]
 for(const slot of plan.slots??[]){
   if(slot.kwh<=0)continue
   const previous=windows.at(-1)
   const to=!plan.shared&&Number.isFinite(kw)&&kw>0
     ?Math.min(slot.to,slot.from+Math.ceil(slot.kwh/kw*3600000)):slot.to
   if(previous?.to===slot.from)previous.to=to
   else windows.push({from:slot.from,to})
 }
 return ['Laddförslag – bilen styrs inte',minimum,plan.ruleId==='extra'?'Andra daggruppen · mål '+form.extraAmount+' '+form.unit:'',plan.createdAt?'Serverprognos från '+local(plan.createdAt):'',plan.level&&Number.isFinite(plan.level.value)&&plan.level.value>=0&&plan.level.value<=100&&plan.createdAt&&
   Number.isSafeInteger(plan.level.measuredAt)&&plan.level.measuredAt<=plan.createdAt&&plan.createdAt-plan.level.measuredAt<300000?
   'Uppmätt batterinivå '+num(plan.level.value)+' % · '+local(plan.level.measuredAt):'',
   plan.shared&&plan.existingOverload?'Platsens övriga last överskrider redan en gräns.':'',
   plan.ready===null?(plan.earliest===null?'Målet hinns inte med vid delad effekt. Ny klartid är okänd.':'Målet hinns inte med. Tidigast klar '+local(Math.ceil(plan.earliest/60000)*60000)):'Beräknas klar '+chargingTime(plan.ready),
 Number.isFinite(plan.required)?'Behövs '+num(plan.required)+' kWh vid boxen · '+(plan.shared?'delad platseffekt efter prioritet och avresa':'planerad energi med konstant effekt'):'',
 first?'Första laddstart '+chargingTime(first.from):'',
 ...windows.map((w,i)=>'Laddpass '+(i+1)+' · '+chargingTime(w.from)+' – '+chargingTime(w.to)),
 plan.shared?'Platsen fördelar effekt efter prioritet och avresa. Lägsta pris kan inte garanteras.':'',
 !plan.complete&&form.kind==='spot'?'Pris saknas för delar av tiden. Förslaget kan inte prisoptimeras för hela perioden.':'',
 'Avresa '+local(plan.deadline)+' · '+num(plan.delivered)+' kWh'+(plan.projected===null?'':' · cirka '+num(plan.projected)+' %'),
 plan.missing>0?'Saknas '+(plan.missing<0.01?'mindre än 0,01':num(plan.missing))+' kWh vid avresa. Välj senare avresa eller lägre mål.':'',
 plan.cost===null?'Kostnad saknas. Pris saknas för hela eller delar av perioden.':num(plan.cost)+' kr · '+(form.kind==='spot'?'Spotreferens exkl. moms, påslag och nät':'eget pris inkl. moms')].filter(Boolean)
}

export const series={kwh:'Energi (kWh)',ore:'Pris (öre/kWh)',cost:'Kostnad (kr)'}
export type Metric=keyof typeof series
export function chart(plan:Preview,metric:Metric){
 const values=plan.slots.map(s=>metric==='cost'&&s.kwh===0?0:s[metric])
 return barSeries(plan.slots,values)
}
function barSeries(slots:{from:number}[],values:(number|null)[]){
 const low=Math.min(0,...values.map(v=>v??0))
 const high=Math.max(0,...values.map(v=>v??0))
 const range=high-low||1
 const baseline=100*(-low/range)
 return {baseline,points:values.map((v,i)=>({
   key:slots[i].from,
   label:local(slots[i].from)+' · '+(v===null?'Saknas':num(v)),
   missing:v===null,
   height:100*Math.abs((v??0)/range),
   bottom:baseline+100*(Math.min(0,v??0)/range),
   negative:v!==null&&v<0,
 }))}
}

export function fieldError(f:Form,k:keyof Form){
 const v=String(f[k]??'')
 if(k==='departure'||k==='extraDeparture'||k==='once')return (k==='once'&&!v)||time.test(v)?'':'Ange TT:MM.'
 if(k==='minSoc'){
   if(!v)return ''
   const targets=[f.amount,...(f.extraDays?[f.extraAmount??'']:[])].map(s=>Number(s.replace(',','.'))).filter(n=>n>0&&n<=100)
   try{value(v,0,Math.min(100,...targets));return ''}catch{return 'Ange 0–100 %, högst gruppens lägsta mål.'}
 }
 if(k==='soc'&&!v)return ''
 const min=k==='ore'?-10000:k==='soc'?0:k==='efficiency'?50:Number.MIN_VALUE
 const max=k==='ore'?10000:k==='kw'?1000:k==='capacity'||((k==='amount'||k==='extraAmount')&&f.unit==='kWh')?2000:100
 try{value(v,min,max);return ''}catch{return 'Ange ett tal '+(min>0&&min<1?'över 0':'från '+min)+' till '+max+'.'}
}


// Keep the editable rule available even if the prior server computation has expired.
export function publishedForecast(data:unknown,account:string,vehicle:string,now=Date.now()):Preview|null{
 if(!data||typeof data!=='object')return null
 const state=data as Record<string,unknown>
 const f=state.forecast as Record<string,unknown>|undefined
 if(!state.rule||state.account!==account||state.vehicle!==vehicle||!f||
    f.scheduleVersion!==state.version||f.deadline!==state.deadline||f.needsSoc||f.disconnected||
    typeof f.createdAt!=='number'||typeof f.validUntil!=='number'||!Number.isSafeInteger(f.createdAt)||
    !Number.isSafeInteger(f.validUntil)||f.createdAt>now||f.validUntil<=now||f.validUntil-f.createdAt>900000)return null
 try{
   const p=decode({account,vehicle,...f},account,vehicle,true).plan
   return p&&p.deadline>=f.validUntil&&p.slots[0].from===f.createdAt&&p.slots[p.slots.length-1].to===p.deadline?p:null
 }catch{return null}
}

const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'})
export type Period='all'|'day'|'month'
export function forecastView(plan:Preview,period:Period,selected:string,metric:Metric,focus:number|null,form:Form){
 const groups=new Map<string,Slot[]>()
 for(const slot of plan.slots){
   const date=period==='all'?'Hela förslaget':calendar.format(slot.from)
   const key=period==='month'?date.slice(0,7):date
   if(!groups.has(key))groups.set(key,[])
   groups.get(key)!.push(slot)
 }
 const keys=Array.from(groups.keys())
 const active=groups.has(selected)?selected:keys[0]
 const slots=groups.get(active)!
 const total=period==='all'?{kwh:plan.delivered,cost:plan.cost}:plan.totals?.[active]
 const source=form.kind==='spot'?'Spotreferens exkl. moms och avgifter':form.kind==='unknown'?'Pris saknas':'Eget pris inkl. moms'
 const detail=(s:Slot)=>[local(s.from)+' – '+local(s.to),'Prognos '+num(s.kwh)+' kWh', 'Medeleffekt '+num(s.kwh*3600000/(s.to-s.from))+' kW',
  s.ore===null?'Pris saknas':num(s.ore)+' öre/kWh',
  s.cost===null&&s.kwh>0?'Kostnad saknas':num(s.cost??0)+' kr',source].join(' · ')
 const chosen=slots.find(s=>s.from===focus)
 return {...chart({...plan,slots},metric),slots,keys,active,detail,selected:chosen?detail(chosen):null,
  caption:!total||!Number.isFinite(total.kwh)?'Periodsumma saknas':
   'Planerat i visade intervall · '+num(total.kwh)+' kWh · '+(total.cost===null||!Number.isFinite(total.cost)?'Ofullständigt prisunderlag':num(total.cost)+' kr')+
   (period==='month'?' · endast förslagets del av månaden':'')}
}

const priceLabels={final:'Fastställt',corrected:'Korrigerat',preliminary:'Preliminärt',missing:'Pris saknas'}
type MeasuredQuarter={measurementReason?:string|null;from:number;measuredWh:number|null;measurementQuality:string;ore:number|null;
 priceStatus:keyof typeof priceLabels;measuredEnergyCost:number|null}
export type HistorySelection={day:string}|{sessionStart:number}
type HistoryIndex={days:string[];sessions:{from:number;to:number;part?:number;parts?:number}[];
 monthly:{measuredIntervals?:number;preliminary?:boolean;corrected?:boolean;month:string;from:number;to:number;invoiceAmount:null;measuredWh:number;gaps:number;measuredEnergyCost:number|null}[]}
function measuredTotal(wh:number,coverage:number|undefined,count:number){
 if(coverage===0)return 'Mätvärden saknas'
 const amount=(wh/1000).toLocaleString('sv-SE')+' kWh'
 if(coverage===undefined)return amount+' · mättäckning okänd'
 return coverage===count?amount:'Delsumma '+amount+' · mätt i '+coverage+' av '+count+' kvartar'
}
function priceNote(preliminary?:boolean,corrected?:boolean){
 if(preliminary===undefined||corrected===undefined)return ' · prisstatus okänd'
 return (preliminary?' · preliminärt pris ingår':'')+(corrected?' · korrigerat pris ingår':'')
}
export function closedPeriodSummary(raw:unknown,account:string,vehicle:string){
 const p=(raw as {closedPeriod?:{history?:HistoryIndex;account:string;vehicle:string;synthetic:boolean;from:number;to:number;
  measuredWh:number;measuredEnergyCost:number|null;intervals:MeasuredQuarter[];invoiceAmount:null}}|null)?.closedPeriod
 if(!p||p.account!==account||p.vehicle!==vehicle||p.synthetic!==true||p.invoiceAmount!==null||
   !Number.isSafeInteger(p.from)||p.from%900000||p.from<0||p.to>Date.now()||
   !Array.isArray(p.intervals)||!p.intervals.length||p.intervals.length>100||
   p.to!==p.from+p.intervals.length*900000||!Number.isSafeInteger(p.measuredWh)||p.measuredWh<0)return null
 const rows:string[]=[]
 const cells:string[][]=[]
 let incomplete=false
 for(const r of p.intervals){
   if(!r||r.from!==p.from+rows.length*900000||typeof r.priceStatus!=='string'||!Object.hasOwn(priceLabels,r.priceStatus)||
     (r.priceStatus==='missing'?r.ore!==null:!Number.isFinite(r.ore))||
     (r.measuredWh===null?r.measurementQuality!=='missing':
       r.measurementQuality!=='validated'||!Number.isSafeInteger(r.measuredWh)||r.measuredWh<0))return null
   const gap=r.measuredWh===null||r.ore===null
   if(gap?r.measuredEnergyCost!==null:!Number.isFinite(r.measuredEnergyCost))return null
   incomplete ||= gap
   const columns=[local(r.from)+' – '+local(r.from+900000),r.measuredWh===null?'Mätvärde saknas':r.measuredWh+' Wh',
     priceLabels[r.priceStatus]+(r.ore===null?'':' '+num(r.ore)+' öre/kWh'),
     r.measuredEnergyCost===null?'Kostnad saknas':num(r.measuredEnergyCost)+' kr',
     r.measuredWh===null?(r.measurementReason==='reset'?'Mätaren återställd':'Okänd mätkvalitet'):'Validerat boxvärde · '+(r.measuredWh/1000).toLocaleString('sv-SE')+' kWh']
   rows.push(columns.join(' · '))
   cells.push(columns)
 }
 if(incomplete?p.measuredEnergyCost!==null:!Number.isFinite(p.measuredEnergyCost))return null
 const graph=(metric:Metric)=>barSeries(p.intervals,p.intervals.map(r=>
   metric==='ore'?r.ore:metric==='cost'?r.measuredEnergyCost:r.measuredWh===null?null:r.measuredWh/1000))
 const choices:{label:string;selection:HistorySelection}[]=[]
 const months:string[]=[]
 if(p.history){
   const {days,sessions,monthly}=p.history
   if(!Array.isArray(days)||!Array.isArray(sessions)||!Array.isArray(monthly)||days.length>33||
     sessions.length>2980||monthly.length>3)return null
   for(const day of days){
     if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return null
     choices.push({label:'Dygn '+day,selection:{day}})
   }
   for(const span of [...sessions,...monthly]){
     if(!span||![span.from,span.to].every(n=>Number.isSafeInteger(n)&&n>=0&&n%900000===0&&n<=Date.now())||
        span.from>=span.to)return null
   }
   for(const run of sessions){
     if(run.to-run.from>90000000)return null
     const {part,parts}=run
     if((part!==undefined||parts!==undefined)&&(!part||!parts||!Number.isInteger(part)||!Number.isInteger(parts)||part<1||part>parts||parts>30))return null
     choices.push({label:'Laddpass '+(part?'del '+part+' av '+parts+' · ':'')+local(run.from)+' – '+local(run.to),selection:{sessionStart:run.from}})
   }
   for(const m of monthly){
     if(m.invoiceAmount!==null||m.month!==calendar.format(m.from).slice(0,7)||m.month!==calendar.format(m.to-1).slice(0,7)||
        !Number.isSafeInteger(m.measuredWh)||m.measuredWh<0||!Number.isSafeInteger(m.gaps)||m.gaps<0||
        (m.gaps?m.measuredEnergyCost!==null:!Number.isFinite(m.measuredEnergyCost)))return null
     const count=(m.to-m.from)/900000
     if(m.measuredIntervals!==undefined&&(!Number.isSafeInteger(m.measuredIntervals)||m.measuredIntervals<0||
       m.measuredIntervals>count||(!m.measuredIntervals&&m.measuredWh!==0)))return null
     if([m.preliminary,m.corrected].some(v=>v!==undefined&&typeof v!=='boolean'))return null
     months.push('Månad '+m.month+' · '+measuredTotal(m.measuredWh,m.measuredIntervals,count)+', '+
       (m.measuredEnergyCost===null?'ofullständigt underlag':num(m.measuredEnergyCost)+' kr')+
       priceNote(m.preliminary,m.corrected)+' · endast '+local(m.from)+' – '+local(m.to))
   }
 }
 return {choices,months,from:p.from,to:p.to,cells,graph,title:'Syntetiskt prov · avslutad period '+local(p.from)+' – '+local(p.to),
   total:measuredTotal(p.measuredWh,p.intervals.filter(r=>r.measuredWh!==null).length,p.intervals.length)+' · '+
     (p.measuredEnergyCost===null?'Ofullständigt underlag':num(p.measuredEnergyCost)+' kr')+
     priceNote(p.intervals.some(r=>r.priceStatus==='preliminary'),p.intervals.some(r=>r.priceStatus==='corrected'))+' · ingen debitering',rows}
}

export type HistorySource={id:string;label:string}
export function historySources(raw:unknown,account:string,vehicle:string,selected?:HistorySource){
 const r=raw as {account:string;vehicle:string;historySources?:HistorySource[];historySource?:string;closedPeriod?:unknown}
 if(!r||r.account!==account||r.vehicle!==vehicle||r.historySource!==selected?.id)throw Error('history')
 const sites=r.historySources
 if(sites===undefined&&!selected)return []
 if(!Array.isArray(sites)||!sites.length||sites.length>50||sites.some(s=>!s||typeof s.id!=='string'||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(s.id)||typeof s.label!=='string'||
    !s.label.trim()||s.label.length>80||/[\p{C}]/u.test(s.label))||
    new Set(sites.map(s=>s.id.toLowerCase())).size!==sites.length||
    new Set(sites.map(s=>s.label.trim().normalize().toLowerCase())).size!==sites.length||
    (selected?!sites.some(s=>s.id===selected.id&&s.label===selected.label):r.closedPeriod!==undefined))throw Error('history')
 return sites
}
