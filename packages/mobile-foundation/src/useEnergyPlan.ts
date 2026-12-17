import {historySources,type HistorySource,body,groupOptions,closedPeriodSummary,decode,publishedForecast,initial,local,type Car,type HistorySelection,type Form,type Preview,type PlanCall} from './energyPlan'

const noticeLabels={risk:'Risk att missa målet',ready:'Målet uppnått',interruption:'Avbrott'}
type Kind=keyof typeof noticeLabels
type Notices={revision:number;choices:Record<Kind,boolean>;event?:{kind:Kind;at:number}}
const kinds=Object.keys(noticeLabels) as Kind[]
type Action='notices'|'preview'|'load'|'clear'|'save'|'move'|'skip'|'restore'|'keep'
type PlanningSite=HistorySource&{maxKw:number;revision:string}
function siteSelection(raw:unknown){
 const {sites,siteId,siteUnavailable}=raw as {sites?:PlanningSite[];siteId?:string|null;siteUnavailable?:boolean}
 if(sites===undefined&&siteId===undefined&&siteUnavailable===undefined)return null
 if(!Array.isArray(sites)||typeof siteUnavailable!=='boolean'||(!sites.length&&!siteUnavailable)||
   sites.some(s=>!s||!/^[a-f0-9]{64}$/.test(s.revision)||!Number.isFinite(s.maxKw)||s.maxKw<=0||s.maxKw>1000)||
   (siteId!==null&&(siteUnavailable||!sites.some(s=>s.id===siteId))))throw Error()
 if(sites.length)historySources({account:'',vehicle:'',historySources:sites},'','')
 return {sites,siteId:siteId??'',siteUnavailable}
}
type State={form:Form;groups:boolean;nextExtra:boolean;version:number;extended:boolean;exception:boolean;skipped?:boolean;deadline:number|null}
// The exported foundation resolves no React package of its own.
type Hooks={
 useState<T>(initial:T):[T,(next:T|((previous:T)=>T))=>void]
 useRef<T>(initial:T):{current:T}
 useEffect(effect:()=>()=>void,deps:readonly unknown[]):void
}
// Only preselect a sole car at initial Web mount. A later list update must
// never redirect an editor to another vehicle or revive a removed assignment.
export function useVehicleChoice(react:Hooks,account:string,cars:Car[],readOnly:boolean,preselect=false){
 const [choice,setChoice]=react.useState({account,id:preselect&&!readOnly&&cars.length===1?cars[0].id:''})
 const valid=choice.account===account&&!readOnly&&choice.id!==''&&cars.some(c=>c.id===choice.id)
 if(choice.account!==account||(choice.id&&!valid))setChoice({account,id:''})
 return {vehicle:valid?choice.id:'',choose:(id:string)=>setChoice({account,id})}
}

export function useEnergyPlan(react:Hooks,account:string,vehicle:string,call:PlanCall){
 const {useState,useEffect,useRef}=react
 const [form,setForm]=useState(initial)
 const [dirty,setDirty]=useState(false)
 const [storedServer,setServer]=useState<State|null>(null)
 const now=Date.now()
 const server=storedServer?.deadline&&storedServer.deadline<=now?null:storedServer
 const [conflict,setConflict]=useState(false)
 const [notices,setNotices]=useState<Notices|null>(null)
 const [places,setPlaces]=useState<ReturnType<typeof siteSelection>>(null)
 const [siteId,selectSite]=useState('')
 const [locations,setLocations]=useState<HistorySource[]>([])
 const [location,setLocation]=useState<HistorySource|undefined>(undefined)
 const [periodReport,setReport]=useState<ReturnType<typeof closedPeriodSummary>>(null)
 const [storedPlan,setPlan]=useState<Preview|null>(null)
 const plan=storedPlan&&Math.min(storedPlan.deadline,storedPlan.validUntil??Infinity)>now?storedPlan:null
 const [message,setMessage]=useState('')
 const [busy,setBusy]=useState(false)
 const [validate,setValidate]=useState(false)
 const pending=useRef<AbortController|null>(null)
 useEffect(()=>()=>pending.current?.abort(),[])
 useEffect(()=>{
   const plan=storedPlan
   if(!plan)return ()=>{}
   const expires=Math.min(plan.validUntil??Infinity,plan.deadline)
   if(!Number.isFinite(expires))return ()=>{}
   const timer=setTimeout(()=>{
     setPlan(old=>old===plan?null:old)
   },Math.max(0,expires-Date.now()))
   return ()=>clearTimeout(timer)
 },[storedPlan])
 useEffect(()=>{
   const server=storedServer
   if(!server?.deadline)return ()=>{}
   const timer=setTimeout(()=>{
     setServer(old=>old===server?null:old)
     setMessage('Avresetiden har passerat. Hämta schemat igen.')
   },Math.max(0,server.deadline-Date.now()))
   return ()=>clearTimeout(timer)
 },[storedServer])
 const change=(patch:Partial<Form>)=>{
   if(pending.current)return
   setPlan(null)
   setMessage('')
   setDirty(true)
   setForm(old=>({...old,...patch}))
 }
 const toggle=(day:number)=>change({days:form.days.includes(day)?form.days.filter(d=>d!==day):[...form.days,day]})
 const stored=server&&server.form!==initial
 const selectedPlace=places?.sites.find(s=>s.id===siteId)
 const clean=stored&&(!places||!!selectedPlace&&places.siteId===siteId)&&JSON.stringify({...form,soc:'',once:''})===JSON.stringify(server.form)
 async function historyPage(history?:HistorySelection,source=location){
   if(pending.current||(history?!periodReport:!source))return
   setReport(null)
   setLocation(undefined)
   const controller=new AbortController()
   pending.current=controller
   setBusy(true)
   try{
     const raw=await call({account,vehicle,apiVersion:2,action:'load',...(history?{history}:{}),...(source?{historySource:source.id}:{})},controller.signal)
     if(controller.signal.aborted)return
     const options=historySources(raw,account,vehicle,source)
     const page=closedPeriodSummary(raw,account,vehicle)
     const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'})
     if(!page||history&&('day' in history?date.format(page.from)!==history.day||date.format(page.to-1)!==history.day:
       page.from!==history.sessionStart))throw Error()
     setLocations(options)
     setLocation(source)
     setReport(page)
     setMessage('Mätperioden hämtades.')
   }catch{
     if(!controller.signal.aborted){setLocations([]);setReport(null);setMessage('Mätperioden kunde inte hämtas.')}
   }finally{
     pending.current=null
     if(!controller.signal.aborted)setBusy(false)
   }
 }
 async function run(action:Action,toggleNotice?:Kind){
   if(pending.current)return
   if(action==='keep'){setConflict(false);setMessage('Dina värden finns kvar. Kontrollera dem innan du sparar.');return}
   const updating=action==='notices'
   if(updating&&(!notices||!toggleNotice||!clean||conflict))return
   const editing=['move','skip','restore'].includes(action)
   const writing=editing||action==='save'||action==='clear'
   if(writing&&(!server||conflict||editing&&!clean))return
   const controller=new AbortController()
   pending.current=controller
   if(action!=='preview'){
     setNotices(null);setReport(null);setLocations([]);setLocation(undefined)
   }
   setBusy(true);setMessage('');setPlan(null)
   setValidate(action==='preview'||action==='save'||action==='move')
   try{
     if(action==='move'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.once))throw Error('input')
     if(places&&(action==='save'||action==='preview')&&(!selectedPlace||Number(form.kw.replace(',','.'))>selectedPlace.maxKw))throw Error('site')
     const grouped=server?.groups&&(action==='preview'||action==='save')
     if(!server?.groups&&form.extraDays&&(action==='preview'||action==='save'))throw Error('input')
     const input={action:editing?'exception':grouped&&action==='save'?'rules':action,
       ...(grouped?groupOptions(form):{}),
       ...(grouped&&selectedPlace?{siteId:selectedPlace.id,siteRevision:selectedPlace.revision}:{}),
       ...(editing?{expectedDeadline:server?.deadline??undefined,change:action==='restore'?null:action==='skip'?{skip:true}:{departure:form.once}}:{}),
       ...(action==='preview'||action==='save'?body(form,action==='preview'):{}),
       ...(writing||updating?{version:server?.version}:{}),
       ...(updating&&toggleNotice&&notices?{revision:notices.revision,choices:{...notices.choices,[toggleNotice]:!notices.choices[toggleNotice]}}:{})}
     const raw=await call({account,vehicle,apiVersion:2,...input},controller.signal)
     const result=decode(raw,account,vehicle,action==='preview')
     if(controller.signal.aborted)return
     if(result.plan)setPlan(result.plan)
     else if(result.form){
       const selection=action==='clear'&&places?{...places,siteId:'',siteUnavailable:false}:siteSelection(raw)
       if((writing||updating)&&action!=='clear'&&places&&selection?.siteId!==siteId)throw Error()
       if(grouped&&action==='save'&&(!result.groups||JSON.stringify(groupOptions(result.form))!==JSON.stringify(groupOptions(form))))throw Error()
       if(writing&&(result.version!==Number(server?.version)+1||(action==='clear')!==(result.form===initial)))throw Error()
       if(action==='load'||updating){
         const n=(raw as {notices?:Notices}).notices
         if(n&&Number.isSafeInteger(n.revision)&&n.revision>=0&&kinds.every(k=>typeof n.choices?.[k]==='boolean')){
           if(updating&&(result.version!==server?.version||n.revision!==Number(notices?.revision)+1||
             !kinds.every(k=>n.choices[k]===input.choices?.[k])))throw Error()
           setNotices(n)
         }else if(updating)throw Error()
         if(updating){setMessage('Lokalt aviseringsval sparat.');return}
       }
       let observation=''
       if(action==='load'){
         const f=(raw as {forecast?:{scheduleVersion:number;createdAt:number;validUntil:number;disconnected?:boolean;needsSoc?:boolean}}).forecast
         const now=Date.now()
         if(f&&f.scheduleVersion===result.version&&Number.isSafeInteger(f.createdAt)&&Number.isSafeInteger(f.validUntil)&&
           f.createdAt<=now&&now<f.validUntil&&f.validUntil-f.createdAt<=900000){
           const status=f.disconnected===true?'Frånkopplad':f.needsSoc===true?'Aktuell batterinivå saknas':''
           if(status)observation=' '+status+' vid beräkningen '+local(f.createdAt)+'.'
         }
         setPlan(publishedForecast(raw,account,vehicle))
         setLocations(historySources(raw,account,vehicle))
         setReport(closedPeriodSummary(raw,account,vehicle))
       }
       setPlaces(selection);selectSite(selection?.siteId??'')
       setServer({...result,groups:result.groups||action==='clear'&&!!server?.groups,extended:result.extended||!!server?.extended})
       setConflict(false)
       setDirty(false)
       setForm({...result.form,soc:action==='save'?form.soc:''})
       setMessage(action==='save'?'Veckoschemat sparades. Tidigare undantag upphör.':
         editing?'Undantaget uppdaterades. Veckoschemat ligger kvar.':
         action==='clear'?'Schemat har rensats.':result.form===initial?'Inget sparat schema.':'Veckoschemat hämtades.'+observation)
     }
   }catch(e){
     if(controller.signal.aborted)return
     if(action==='load')setServer(null)
     const changedSite=e instanceof Error&&e.message==='siteChanged'
     if(changedSite||e instanceof Error&&e.message==='version'){
       setConflict(true);setServer(null)
       if(changedSite)selectSite('')
       setMessage(changedSite?'Laddplatsen har ändrats. Hämta schemat igen och kontrollera högsta tillåtna effekt.':
         'Schemat ändrades. Dina värden finns kvar. Hämta på nytt.')
       try{
         const latestRaw=await call({account,vehicle,apiVersion:2,action:'load'},controller.signal)
         const latest=decode(latestRaw,account,vehicle,false)
         if(!controller.signal.aborted&&latest.form){
           const newPlaces=siteSelection(latestRaw)
           if(places||newPlaces){
             setPlaces(newPlaces)
             if(!newPlaces?.sites.some(s=>s.id===siteId&&s.revision===selectedPlace?.revision))selectSite('')
           }
           setServer(latest)
           setMessage(changedSite?'Laddplatsen har ändrats. Behåll dina värden eller hämta schemat igen. Välj plats och kontrollera högsta tillåtna effekt.':
             'Konflikt. Hämta serverns schema eller behåll dina värden för fortsatt redigering.')
         }
       }catch{/* Keep writes locked until a successful read. */}
     }else setMessage(e instanceof Error&&e.message==='site'?'Välj plats och kontrollera högsta tillåtna effekt.':
       e instanceof Error&&e.message==='input'?'Kontrollera tider, veckodagar och värden.':
       e instanceof Error&&e.message==='soc'?'Ange aktuell batterinivå eller välj kWh.':'Planeringen är inte tillgänglig för kontot just nu.')
   }finally{
     if(!controller.signal.aborted)setBusy(false)
     pending.current=null
   }
 }
 const actions:[Action,string][]=[['load','Hämta schema'],['preview','Visa förslag']]
 if(server&&conflict)actions.push(['keep','Behåll mina värden'])
 if(server&&!conflict){
   actions.push(['save',server.exception?'Spara och ta bort undantag':'Spara veckoschema'])
   if(stored)actions.push(['clear','Rensa schema'])
   if(clean&&server.extended){
     if(!server.skipped)actions.push(['move','Spara tiden i Bara nästa gång'],['skip','Hoppa över nästa avresa'])
     if(server.exception)actions.push(['restore','Återställ veckotid'])
   }
 }
 const comparison=conflict&&server?(stored?'Serverns version '+server.version+' · '+server.form.days.join(', ')+' · '+server.form.departure+' · '+server.form.amount+' '+server.form.unit+' · '+server.form.kw+' kW · '+server.form.kind+' '+server.form.ore+
    (server.form.extraDays?' · andra gruppen '+server.form.extraDays.join(', ')+' '+server.form.extraDeparture+' '+server.form.extraAmount+' '+server.form.unit:'')+
    (server.form.priority?' · prioritet '+server.form.priority+(server.form.minSoc?' · lägsta nivå '+server.form.minSoc+' %':''):''):'Serverns schema är rensat.'):''
 const status=server?.deadline?'Nästa avresa '+local(server.deadline)+(server.nextExtra?' · andra daggruppen':'')+(server.skipped?' · En avresa är överhoppad. Återställ veckotiden innan du ändrar en annan avresa.':server.exception?' · engångsändring':''):''
 const event=notices?.event
 const noticeMessage=event&&kinds.includes(event.kind)&&notices.choices[event.kind]&&Number.isSafeInteger(event.at)&&event.at>=0&&event.at<=Date.now()
   ?'Lokal testavisering · '+noticeLabels[event.kind]+' · '+local(event.at):''
 const preferences=notices&&clean&&!conflict?kinds.filter(k=>k!=='ready'||form.unit==='%').map(k=>({label:noticeLabels[k],active:notices.choices[k],toggle:()=>void run('notices',k)})):[]
 const groups=server?.groups&&!conflict
 const extraDays=form.extraDays
 const addGroup=()=>change({extraDays:[1,2,3,4,5,6,7].filter(d=>!form.days.includes(d)),
   extraDeparture:'09:00',extraAmount:form.amount,extraEnabled:true})
 const removeGroup=()=>change({extraDays:undefined,extraDeparture:undefined,extraAmount:undefined,extraEnabled:undefined})
 const toggleExtra=(day:number)=>change({extraDays:extraDays?.includes(day)?extraDays.filter(d=>d!==day):[...extraDays??[],day]})
 const groupError=extraDays&&(!extraDays.length||extraDays.some(d=>form.days.includes(d)))?'Välj minst en dag i andra gruppen. En dag får bara finnas i en grupp.':''
 const planningSites=places?.sites.map(s=>({id:s.id,label:s.label+' · högst '+s.maxKw+' kW',selected:siteId===s.id,
   choose:()=>{if(!pending.current){setDirty(true);selectSite(s.id);setPlan(null);setMessage('')}}}))
 return {dirty,planningSites,unavailableSite:places?.siteUnavailable,locations,location,historyPage,groups,addGroup,removeGroup,toggleExtra,groupError,preferences,noticeMessage,periodReport,form,change,toggle,run,busy,plan,message:[message,comparison,status].filter(Boolean).join(' '),actions,validate}
}

export const batteryFields=[
 ['capacity','Användbar kapacitet (kWh)'],['stored','Lagrat nu (kWh)'],['reserve','Reserv (kWh)'],
 ['inputLimit','Laddgräns (kW)'],['outputLimit','Urladdningsgräns (kW)'],['inverterLimit','Växelriktarens gräns (kW)'],
 ['chargeEfficiency','Laddverkningsgrad (%)'],['dischargeEfficiency','Urladdningsverkningsgrad (%)'],
 ['load','Huslast utan batteri (kW)'],['solar','Solproduktion (kW)']
] as const
type BatterySite={account:string;label:string}
export function useBatterySites(react:Hooks,call:PlanCall){
 const [sites,setSites]=react.useState<BatterySite[]>([])
 const [selected,select]=react.useState('')
 const [status,show]=react.useState('')
 const pending=react.useRef<AbortController|null>(null)
 react.useEffect(()=>()=>pending.current?.abort(),[call])
 async function load(){
   pending.current?.abort()
   const c=new AbortController()
   pending.current=c
   setSites([]);select('');show('Hämtar platser…')
   try{
     const r=await call({apiVersion:2,action:'batterySites'},c.signal) as {sites:BatterySite[]}
     if(c.signal.aborted)return
     if(!Array.isArray(r.sites)||r.sites.length>50||!r.sites.every(s=>s&&typeof s.account==='string'&&
       /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s.account)&&
       typeof s.label==='string'&&s.label.trim().length&&s.label.length<=80)||
       new Set(r.sites.map(s=>s.account)).size!==r.sites.length)throw Error()
     setSites(r.sites)
     show(r.sites.length?'Välj plats för en manuell prognos.':'Ingen plats med aktiv batteribehörighet.')
   }catch{if(!c.signal.aborted)show('Batteriplatserna kunde inte hämtas.')}
 }
 return {sites,selected,select,status,load}
}
export const phaseOptions=['Utan fasuppgifter','L1','L2','L3','Trefas'] as const
export const inverterOptions=[['separate','Separat växelriktare'],['shared','Delad med solceller']] as const
const phaseFields=[
 ['siteLimit','Total importgräns (kW)'],
 ...[1,2,3].flatMap(i=>[
  ['load'+i,'Huslast L'+i+' (kW)'],['solar'+i,'Solproduktion L'+i+' (kW)'],['limit'+i,'Importgräns L'+i+' (kW)']
 ] as const)
] as const

export const batteryTrials=[['quarter','Kvartspris'],['fixed','Fastpris'],['monthly','Månadspris'],['portfolio','Portföljpris']] as const
type TrialTariff=typeof batteryTrials[number][0]

export function useBatteryPreview(react:Parameters<typeof useEnergyPlan>[0],account:string,call:PlanCall,independent=false){
 const [values,set]=react.useState<Record<string,string>>({})
 const [message,show]=react.useState('')
 const [trialRows,setTrialRows]=react.useState<string[]>([])
 const pending=react.useRef<AbortController|null>(null)
 react.useEffect(()=>()=>pending.current?.abort(),[account])
 function change(k:string,v:string){
   pending.current?.abort()
   setTrialRows([]);show('')
   set(old=>({...old,[k]:v}))
 }
 const phase=values.phase||phaseOptions[0]
 const detailed=phase!==phaseOptions[0]
 const fields=detailed?[...batteryFields.filter(([key])=>key!=='load'&&key!=='solar'),...phaseFields]:batteryFields
 async function calculate(mode:'self'|'off'|'trial',trialTariff?:TrialTariff){
   setTrialRows([])
   pending.current?.abort()
   const c=new AbortController()
   pending.current=c
   const payload:Record<string,number>={}
   for(const [k,label] of fields){
     const n=Number(values[k]?.replace(',','.'))
     const efficiency=k.endsWith('Efficiency')
     if(!/^\d+([.,]\d+)?$/.test(values[k]??'')||n>100000||(k==='capacity'&&!n)||efficiency&&(!n||n>100)){
       show('Kontrollera '+label);return
     }
     payload[k]=efficiency?n/100:n
   }
   if(Math.max(payload.stored,payload.reserve)>payload.capacity){show('Reserv och lagrad energi får inte överstiga kapaciteten.');return}
   let phaseProfile
   if(detailed){
     const {inverter}=values
     if(inverter!=='separate'&&inverter!=='shared'){show('Ange om växelriktaren delas med solceller.');return}
     const vector=(prefix:string)=>[1,2,3].map(i=>{
       const key=prefix+i
       const value=payload[key]
       delete payload[key]
       return value
     })
     const other=vector('load'),solar=vector('solar'),limits=vector('limit')
     payload.load=other.reduce((a,b)=>a+b,0)
     payload.solar=solar.reduce((a,b)=>a+b,0)
     if(Math.max(payload.load,payload.solar)>100000){show('Kontrollera summan av fasvärdena.');return}
     if(inverter==='shared'&&payload.solar>payload.inverterLimit+1e-8){
       show('Solproduktionen överstiger den delade växelriktarens gräns.');return
     }
     const phases=phase==='Trefas'?[0,1,2]:[Number(phase.slice(1))-1]
     phaseProfile={other,solar,limits,siteLimit:payload.siteLimit,phases,inverter}
     delete payload.siteLimit
   }
   show('Beräknar…')
   try{
     const r=await call({account,apiVersion:2,action:independent?'siteBattery':'battery',mode,...payload,...(trialTariff?{trialTariff}:{}),
       ...(phaseProfile?{phaseProfile}:{})},c.signal) as Record<string,unknown>
     if(c.signal.aborted)return
     if(r.account!==account||r.execution!=='not_dispatched')throw Error()
     const fmt=(n:unknown)=>Number(n).toLocaleString('sv-SE',{maximumFractionDigits:2})
     if(mode==='trial'){
       const label=batteryTrials.find(([id])=>id===trialTariff)?.[1]
       if(!label||r.synthetic!==true||r.tariff!==trialTariff||!detailed)throw Error()
       if(r.complete===false&&r.reason==='price'){show('Ofullständigt provpris. Ingen prisoptimering.');return}
       if(r.complete!==true||!Array.isArray(r.slots)||r.slots.length!==8||
         ![r.baselineCost,r.plannedCost,r.stored,r.reservePercent].every(Number.isFinite)||
         typeof r.initialOverload!=='boolean'||typeof r.belowReserve!=='boolean'||
         Math.abs(Number(r.stored)-payload.stored)>1e-7)throw Error()
       let last=0
       const rows=r.slots.map((s,i)=>{
         if(!s||![s.kw,s.gridKw,s.stored,s.cost,s.ore].every(Number.isFinite)||
           !Number.isSafeInteger(s.from)||s.from%900000!==0||s.to!==s.from+900000||(i&&s.from!==last)||
           !Number.isSafeInteger(s.priceRevision)||s.priceRevision<1||!['final','corrected'].includes(s.priceStatus)||
           typeof s.overloaded!=='boolean'||s.overloaded&&!r.initialOverload||
           s.stored<Math.min(payload.reserve,payload.stored)-1e-7||s.stored>payload.capacity+1e-7)throw Error()
         last=s.to
         return local(s.from)+' · '+fmt(s.ore)+' öre/kWh · '+(s.priceStatus==='corrected'?'rättat':'fastställt')+
           ' v'+s.priceRevision+' · '+(s.kw>0?'ladda ':s.kw<0?'urladda ':'vila ')+fmt(Math.abs(s.kw))+' kW · '+
           fmt(s.stored)+' kWh lagrat · nät '+fmt(s.gridKw)+' kW · '+fmt(s.cost)+' kr'
       })
       setTrialRows(rows)
       show(label+' · syntetiskt avtal. Två timmar med oförändrad last och sol. Elhandel inklusive moms och påslag. Nät, skatt, slitage och exportvärde ingår inte. '+
         'Med batteri '+fmt(r.plannedCost)+' kr · avstängt '+fmt(r.baselineCost)+' kr · slutnivå '+fmt(r.stored)+' kWh · reserv '+
         fmt(r.reservePercent)+' % ('+fmt(payload.reserve)+' kWh). Ingen styrning.'+
         (r.initialOverload?' Befintlig överlast.':'')+(r.belowReserve?' Under reserv. Urladdning spärrad.':''))
       return
     }
     if(![r.kw,r.gridKw,r.stored,r.reservePercent].every(Number.isFinite))throw Error()
     let details=''
     if(detailed){
       const net=r.netByPhase
       if(!Array.isArray(net)||net.length!==3||!net.every(Number.isFinite)||
         typeof r.initialOverload!=='boolean'||typeof r.overloaded!=='boolean')throw Error()
       details=' '+net.map((n,i)=>'L'+(i+1)+' '+fmt(n)+' kW').join(' · ')+'.'
       if(r.initialOverload)details+=' Befintlig överlast.'
       if(r.overloaded)details+=' Importgräns överskriden i prognosen.'
     }
     show((r.belowReserve?'Under reserv. Urladdning spärrad. ':'')+'Efter 15 minuter '+fmt(r.stored)+' kWh · reserv '+fmt(r.reservePercent)+' % ('+fmt(payload.reserve)+' kWh) · batteri '+fmt(r.kw)+' kW (+ laddning) · nät '+fmt(r.gridKw)+' kW (+ import).'+details)
   }catch{if(!c.signal.aborted)show('Batteriförslaget är inte tillgängligt för kontot.')}
 }
 return {values,message,change,calculate,phase,detailed,fields,trialRows}
}

export function useDeparture(react:Hooks,account:string,vehicle:string,call:PlanCall){
 const {useEffect,useRef,useState}=react
 const pending=useRef<AbortController|null>(null)
 const [busy,setBusy]=useState(false)
 const [result,setResult]=useState<{deadline:number;validUntil:number}|null>(null)
 const [error,setError]=useState(false)
 useEffect(()=>()=>pending.current?.abort(),[])
 useEffect(()=>{
   if(!result)return ()=>{}
   const timer=setTimeout(()=>setResult(null),Math.max(0,result.validUntil-Date.now()))
   return ()=>clearTimeout(timer)
 },[result])
 const read=async()=>{
   if(pending.current)return
   const request=new AbortController()
   pending.current=request
   setResult(null);setBusy(true);setError(false)
   try{
     const r=await call({account,vehicle,apiVersion:2,action:'nextDeparture'},request.signal) as {
       account:string;vehicle:string;permissions:string[];deadline:number;validUntil:number}
     if(request.signal.aborted)return
     const now=Date.now()
     if(r.account!==account||r.vehicle!==vehicle||!Array.isArray(r.permissions)||r.permissions.length!==1||
       r.permissions[0]!=='energy.read'||!Number.isSafeInteger(r.deadline)||!Number.isSafeInteger(r.validUntil)||
       r.validUntil<=now||r.validUntil>now+900000||r.deadline<r.validUntil||r.deadline>now+15*86400000)throw Error()
     setResult({deadline:r.deadline,validUntil:r.validUntil})
   }catch{
     if(!request.signal.aborted)setError(true)
   }finally{
     if(!request.signal.aborted)setBusy(false)
     pending.current=null
   }
 }
 return {read,busy,message:busy?'Hämtar avresa…':error?'Ingen delad avresa är tillgänglig.':
   result?'Nästa avresa '+local(result.deadline)+' · uppgiften gäller till '+local(result.validUntil):''}
}

type FamilyShare={id:string;until:number;deadline?:number;validUntil?:number}
type FamilyAction='familyRequest'|'familyRead'|'familyLeave'|'familyGrant'|'familyRevoke'|'familyList'
const familyCode=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export function useFamilySharing(react:Hooks,call:PlanCall,owner?:{account:string;vehicle:string}){
 const [code,setCode]=react.useState('')
 const [shares,setShares]=react.useState<FamilyShare[]>([])
 const [next,setNext]=react.useState('')
 const [busy,setBusy]=react.useState(false)
 const [status,setStatus]=react.useState('')
 const pending=react.useRef<AbortController|null>(null)
 react.useEffect(()=>()=>pending.current?.abort(),[])
 react.useEffect(()=>{
   if(!shares.length)return ()=>{}
   const expires=Math.min(...shares.map(s=>s.validUntil??s.until))
   const timer=setTimeout(()=>{setShares([]);setNext('');setStatus('Uppdatera för att se aktuell delning.')},Math.max(0,expires-Date.now()))
   return ()=>clearTimeout(timer)
 },[shares])
 const [expiresAt,setExpiresAt]=react.useState(0)
 react.useEffect(()=>{
   if(!code||!expiresAt||owner)return ()=>{}
   const timer=setTimeout(()=>{setCode('');setStatus('Koden har gått ut. Skapa en ny mottagarkod.')},Math.max(0,expiresAt-Date.now()))
   return ()=>clearTimeout(timer)
 },[code,expiresAt,owner])
 const run=async(action:FamilyAction,id?:string)=>{
   if(pending.current)return
   const c=new AbortController()
   pending.current=c
   const requestedAt=Date.now()
   if(action==='familyRequest')setCode('')
   setBusy(true);setShares([]);setNext('');setStatus('')
   try{
     if(id!==undefined&&!familyCode.test(id))throw Error()
     const r=await call({apiVersion:2,action,...owner,...(id?action==='familyRead'?{after:id}:{id}:{})},c.signal) as {
       account?:string;vehicle?:string;id?:string;revoked?:boolean;shares?:FamilyShare[];next?:string}
     if(c.signal.aborted)return
     if(r.account!==owner?.account||r.vehicle!==owner?.vehicle)throw Error()
     if(action==='familyRequest'){
       if(!r.id||!familyCode.test(r.id))throw Error()
       setExpiresAt(requestedAt+900000);setCode(r.id);setStatus('Ge koden till bilägaren inom 15 minuter. Tidigare oanvänd kod har upphört.')
     }else if(action==='familyLeave'){
       if(!r.revoked||r.id!==id)throw Error()
       setCode('');setStatus('Delningen har avslutats.')
     }else{
       const now=Date.now()
       if(!Array.isArray(r.shares)||r.shares.length>20||r.shares.some(s=>!familyCode.test(s.id)||
         !Number.isSafeInteger(s.until)||s.until<=now||s.until>now+86460000||
         ((s.deadline!==undefined||s.validUntil!==undefined)&&
         (owner||!s.deadline||!s.validUntil||!Number.isSafeInteger(s.deadline)||!Number.isSafeInteger(s.validUntil)||
         s.validUntil<=now||s.validUntil>Math.min(s.deadline,s.until,now+900000)))))throw Error()
       if(action==='familyGrant'&&!r.shares.some(s=>s.id===id))throw Error()
       if(action==='familyRevoke'&&r.shares.some(s=>s.id===id))throw Error()
       if(r.next!==undefined){
         if(action!=='familyRead'||!familyCode.test(r.next)||r.next===id)throw Error()
         setNext(r.next)
       }
       setShares(r.shares);setCode('')
       setStatus(action==='familyRevoke'?'Delningen har avslutats.':action==='familyGrant'?'Delning aktiverad.':
         r.shares.length?'':r.next?'Fler delningar finns att kontrollera.':'Ingen aktiv delning.')
     }
   }catch{
     if(!c.signal.aborted)setStatus('Kunde inte bekräfta delningen. Kontrollera koden och uppdatera.')
   }finally{
     if(!c.signal.aborted)setBusy(false)
     pending.current=null
   }
 }
 const actions:[string,()=>Promise<void>][]=[
   [owner?'Visa delningar':'Hämta delade avresor',()=>run(owner?'familyList':'familyRead')]]
 if(!owner&&next)actions.push(['Visa nästa sida med delningar',()=>run('familyRead',next)])
 if(!owner)actions.push(['Skapa mottagarkod',()=>run('familyRequest')])
 else if(familyCode.test(code))actions.push(['Dela avresetid i 24 timmar',()=>run('familyGrant',code)])
 const rows=shares.map(s=>({id:s.id,label:'Delning '+s.id.slice(0,8)+' · till '+local(s.until)+
   (owner?'':s.deadline?' · Nästa avresa '+local(s.deadline):' · Väntar på ny prognos'),
   revoke:()=>run(owner?'familyRevoke':'familyLeave',s.id)}))
 return {code,setCode:(value:string)=>setCode(value.trim().toLowerCase()),status,busy,actions,rows}
}
