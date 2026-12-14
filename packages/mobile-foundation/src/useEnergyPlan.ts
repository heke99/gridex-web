import {body,decode,initial,local,type Form,type Preview,type PlanCall} from './energyPlan'

type Action='preview'|'load'|'clear'|'save'|'move'|'skip'|'restore'|'keep'
type State={form:Form;version:number;extended:boolean;exception:boolean;deadline:number|null}
export function useEnergyPlan(react:Pick<typeof import('react'),'useState'|'useRef'>&{useEffect:(effect:()=>()=>void,deps:readonly unknown[])=>void},account:string,vehicle:string,call:PlanCall){
 const {useState,useEffect,useRef}=react
 const [form,setForm]=useState(initial)
 const [server,setServer]=useState<State|null>(null)
 const [conflict,setConflict]=useState(false)
 const [plan,setPlan]=useState<Preview|null>(null)
 const [message,setMessage]=useState('')
 const [busy,setBusy]=useState(false)
 const [validate,setValidate]=useState(false)
 const pending=useRef<AbortController|null>(null)
 useEffect(()=>()=>pending.current?.abort(),[])
 const change=(patch:Partial<Form>)=>{
   if(pending.current)return
   setPlan(null)
   setMessage('')
   setForm(old=>({...old,...patch}))
 }
 const toggle=(day:number)=>change({days:form.days.includes(day)?form.days.filter(d=>d!==day):[...form.days,day]})
 const stored=server&&server.form!==initial
 const clean=stored&&JSON.stringify({...form,soc:'',once:''})===JSON.stringify(server.form)
 async function run(action:Action){
   if(pending.current)return
   if(action==='keep'){setConflict(false);return}
   const editing=['move','skip','restore'].includes(action)
   const writing=editing||action==='save'||action==='clear'
   if(writing&&(!server||conflict||editing&&!clean))return
   const controller=new AbortController()
   pending.current=controller
   setBusy(true);setMessage('');setPlan(null)
   setValidate(action==='preview'||action==='save'||action==='move')
   const read=async(input:object,preview=false)=>decode(await call({account,vehicle,...input},controller.signal),account,vehicle,preview)
   try{
     if(action==='move'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.once))throw Error('input')
     const input={action:editing?'exception':action,
       ...(editing?{change:action==='restore'?null:action==='skip'?{skip:true}:{departure:form.once}}:{}),
       ...(action==='preview'||action==='save'?body(form,action==='preview'):{}),
       ...(writing?{version:server?.version}:{})}
     const result=await read(input,action==='preview')
     if(controller.signal.aborted)return
     if(result.plan)setPlan(result.plan)
     else if(result.form){
       if(writing&&(result.version!==Number(server?.version)+1||(action==='clear')!==(result.form===initial)))throw Error()
       setServer({...result,extended:result.extended||!!server?.extended})
       setConflict(false)
       setForm({...result.form,soc:action==='save'?form.soc:''})
       setMessage(action==='save'?'Veckoschemat sparades. Tidigare undantag upphör.':
         editing?'Undantaget uppdaterades. Veckoschemat ligger kvar.':
         action==='clear'?'Schemat har rensats.':result.form===initial?'Inget sparat schema.':'Veckoschemat hämtades.')
     }
   }catch(e){
     if(controller.signal.aborted)return
     if(e instanceof Error&&e.message==='version'){
       setConflict(true);setServer(null)
       setMessage('Schemat ändrades. Dina värden finns kvar. Hämta på nytt.')
       try{
         const latest=await read({action:'load'})
         if(!controller.signal.aborted&&latest.form){
           setServer(latest)
           setMessage('Konflikt. Hämta serverns schema eller behåll dina värden för fortsatt redigering.')
         }
       }catch{/* Keep writes locked until a successful read. */}
     }else setMessage(e instanceof Error&&e.message==='input'?'Kontrollera tider, veckodagar och värden.':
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
     actions.push(['move','Spara tiden i Bara nästa gång'],['skip','Hoppa över nästa avresa'])
     if(server.exception)actions.push(['restore','Återställ veckotid'])
   }
 }
 const comparison=conflict&&server?(stored?'Serverns version '+server.version+' · '+server.form.days.join(', ')+' · '+server.form.departure+' · '+server.form.amount+' '+server.form.unit+' · '+server.form.kw+' kW · '+server.form.kind+' '+server.form.ore:'Serverns schema är rensat.'):''
 const status=server?.deadline?'Nästa avresa '+local(server.deadline)+(server.exception?' · engångsändring':''):''
 return {form,change,toggle,run,busy,plan,message:[message,comparison,status].filter(Boolean).join(' '),actions,validate}
}
