export type PlanCall = (input:object,signal:AbortSignal)=>Promise<unknown>
export type Car={id:string;plate:string}
export type Form={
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
export const num=(n:number)=>n.toLocaleString('sv-SE',{maximumFractionDigits:2})
export function fields(f:Form):[keyof Form,string][]{
 const list:[keyof Form,string][]=[['departure','Klar senast (TT:MM)'],['once','Bara nästa gång (TT:MM, valfritt)'],['amount','Mål ('+f.unit+')']]
 if(f.unit==='%')list.push(['capacity','Användbar kapacitet (kWh)'],['efficiency','Laddverkningsgrad (% · 90 är ett antagande)'],['soc','Batteri nu (%)'])
 if(!['spot','unknown'].includes(f.kind))list.push(['ore','Eget pris inkl. moms (öre/kWh)'])
 list.splice(list.findIndex(([k])=>k==='ore')<0?list.length:list.length-1,0,['kw','Tillgänglig effekt (kW)'])
 return list
}
const time=/^([01]\d|2[0-3]):[0-5]\d$/
function value(s:string,min:number,max:number){
 const n=Number(s.replace(',','.'))
 if(!/^-?\d+([.,]\d+)?$/.test(s)||!(n>=min&&n<=max))throw Error('input')
 return n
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
export type Preview={validUntil?:number;createdAt?:number;required:number;complete:boolean;ready:number|null;deadline:number;earliest:number;missing:number;delivered:number;cost:number|null;projected:number|null;slots:Slot[]}
export function decode(data:unknown,account:string,vehicle:string,preview:boolean){
 if(!data||typeof data!=='object')throw Error()
 const x=data as Record<string,unknown>
 if(x.account!==account||x.vehicle!==vehicle)throw Error()
 if(x.conflict===true)throw Error('version')
 if(preview){
  if(x.needsSoc===true)throw Error('soc')
  const p=data as Preview
  const optional=(n:number|null)=>n===null||Number.isFinite(n)
  if(x.execution!=='not_dispatched'||typeof p.complete!=='boolean'||![p.required,p.deadline,p.earliest,p.missing,p.delivered].every(Number.isFinite)||
    ![p.ready,p.projected,p.cost].every(optional)||!Array.isArray(p.slots)||!p.slots.length||p.slots.length>1350||
    !p.slots.every(s=>[s.from,s.to,s.kwh].every(Number.isFinite)&&s.to>s.from&&s.kwh>=0&&optional(s.cost)&&optional(s.ore)))throw Error()
  return {plan:p}
 }
 if(!Number.isSafeInteger(x.version)||(x.version as number)<0)throw Error()
 if(x.rule===undefined||x.rule!==null&&typeof x.rule!=='object')throw Error()
 const r=x.rule as ReturnType<typeof body>['schedule']|null
 const form:Form=r?{...initial,departure:r.departure,days:r.days,kw:String(r.kw),unit:r.goal.unit,amount:String(r.goal.amount),
  capacity:String(r.goal.capacity??''),efficiency:String(Math.round((r.goal.efficiency??.9)*10000)/100),kind:r.tariff.kind,
  area:r.tariff.area??'SE3',ore:String(r.tariff.ore??'')}:initial
 if(r){
  if(!Array.isArray(r.days)||!r.days.every(d=>Number.isInteger(d)&&d>=1&&d<=7)||!Object.prototype.hasOwnProperty.call(labels,form.kind)||
    !areas.includes(form.area)||!['%','kWh'].includes(form.unit))throw Error()
  body(form,false)
 }
 return {form,version:x.version as number,extended:Object.hasOwn(x,'exception'),
  exception:!!x.exception,deadline:typeof x.deadline==='number'?x.deadline:null}
}
export function summary(plan:Preview,form:Form){
 const first=plan.slots?.find(s=>s.kwh>0)
 return ['Laddförslag – bilen styrs inte',plan.createdAt?'Serverprognos från '+local(plan.createdAt):'',plan.ready===null?'Målet hinns inte med. Tidigast klar '+local(plan.earliest):'Beräknas klar '+local(plan.ready),
 Number.isFinite(plan.required)?'Behövs '+num(plan.required)+' kWh vid boxen · planerad energi med konstant effekt':'',
 first?'Första laddkvart '+local(first.from)+' – '+local(first.to):'',
 'Avresa '+local(plan.deadline)+' · '+num(plan.delivered)+' kWh'+(plan.projected===null?'':' · cirka '+num(plan.projected)+' %'),
 plan.missing>0?'Saknas '+num(plan.missing)+' kWh vid avresa. Välj senare avresa eller lägre mål.':'',
 plan.cost===null?'Kostnad saknas. Pris saknas för hela eller delar av perioden.':num(plan.cost)+' kr · '+(form.kind==='spot'?'Spotreferens exkl. moms, påslag och nät':'eget pris inkl. moms')].filter(Boolean)
}

export const series={kwh:'Energi (kWh)',ore:'Pris (öre/kWh)',cost:'Kostnad (kr)'}
export type Metric=keyof typeof series
export function chart(plan:Preview,metric:Metric){
 const values=plan.slots.map(s=>metric==='cost'&&s.kwh===0?0:s[metric])
 const low=Math.min(0,...values.map(v=>v??0))
 const high=Math.max(0,...values.map(v=>v??0))
 const range=high-low||1
 const baseline=100*(-low/range)
 return {baseline,points:values.map((v,i)=>({
   key:plan.slots[i].from,
   label:local(plan.slots[i].from)+' · '+(v===null?'Saknas':num(v)),
   missing:v===null,
   height:100*Math.abs((v??0)/range),
   bottom:baseline+100*(Math.min(0,v??0)/range),
   negative:v!==null&&v<0,
 }))}
}

export function fieldError(f:Form,k:keyof Form){
 const v=String(f[k])
 if(k==='departure'||k==='once')return (k==='once'&&!v)||time.test(v)?'':'Ange TT:MM.'
 if(k==='soc'&&!v)return ''
 const min=k==='ore'?-10000:k==='soc'?0:k==='efficiency'?50:Number.MIN_VALUE
 const max=k==='ore'?10000:k==='kw'?1000:k==='capacity'||(k==='amount'&&f.unit==='kWh')?2000:100
 try{value(v,min,max);return ''}catch{return 'Ange ett tal '+(min>0&&min<1?'över 0':'från '+min)+' till '+max+'.'}
}


// Keep the editable rule available even if the prior server computation has expired.
export function publishedForecast(data:unknown,account:string,vehicle:string,now=Date.now()):Preview|null{
 if(!data||typeof data!=='object')return null
 const state=data as Record<string,unknown>
 const f=state.forecast as Record<string,unknown>|undefined
 if(!state.rule||state.account!==account||state.vehicle!==vehicle||!f||
    f.scheduleVersion!==state.version||f.deadline!==state.deadline||f.needsSoc||
    typeof f.createdAt!=='number'||typeof f.validUntil!=='number'||!Number.isSafeInteger(f.createdAt)||
    !Number.isSafeInteger(f.validUntil)||f.createdAt>now||f.validUntil<=now||f.validUntil-f.createdAt>900000)return null
 try{
   const p=decode({account,vehicle,...f},account,vehicle,true).plan
   return p&&p.deadline>=f.validUntil&&p.slots[0].from===f.createdAt&&p.slots[p.slots.length-1].to===p.deadline?p:null
 }catch{return null}
}
