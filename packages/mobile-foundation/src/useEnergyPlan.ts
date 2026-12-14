import {body,decode,initial,type Form,type Preview,type PlanCall} from './energyPlan'

export function useEnergyPlan(react:typeof import('react'),account:string,vehicle:string,call:PlanCall){
 const {useState,useEffect,useRef}=react
 const [form,setForm]=useState(initial)
 const [version,setVersion]=useState<number|null>(null)
 const [stored,setStored]=useState(false)
 const [plan,setPlan]=useState<Preview|null>(null)
 const [message,setMessage]=useState('')
 const [busy,setBusy]=useState(false)
 const pending=useRef<AbortController|null>(null)
 useEffect(()=>()=>pending.current?.abort(),[])
 const change=(patch:Partial<Form>)=>{
   setPlan(null)
   setMessage('')
   setForm(old=>({...old,...patch}))
 }
 const toggle=(day:number)=>change({days:form.days.includes(day)?form.days.filter(d=>d!==day):[...form.days,day]})
 async function run(action:'preview'|'load'|'clear'|'save'){
   if(pending.current)return
   const controller=new AbortController()
   pending.current=controller
   setBusy(true);setMessage('');setPlan(null)
   try{
     const input={account,vehicle,action,
       ...(action==='preview'||action==='save'?body(form,action==='preview'):{}),
       ...(action==='save'||action==='clear'?{version}:{})}
     const result=decode(await call(input,controller.signal),account,vehicle,action==='preview')
     if(controller.signal.aborted)return
     if(result.plan)setPlan(result.plan)
     else if(result.form){
       setVersion(result.version)
       setStored(result.form!==initial)
       setForm(action==='save'?form:result.form)
       setMessage(action==='save'?'Veckoschemat sparades. Batterinivå nu och engångstid sparas inte.':
          action==='clear'?'Schemat har rensats.':result.form===initial?'Inget sparat schema.':'Veckoschemat hämtades.')
     }
   }catch(e){
     if(!controller.signal.aborted)setMessage(e instanceof Error&&e.message==='input'?'Kontrollera tider, veckodagar och värden.':
       e instanceof Error&&e.message==='version'?'Schemat ändrades. Hämta på nytt.':'Planeringen är inte tillgänglig för kontot just nu.')
   }finally{
     if(!controller.signal.aborted)setBusy(false)
     pending.current=null
   }
 }
 const actions=[['load','Hämta schema'],['preview','Visa förslag'],['save','Spara veckoschema'],['clear','Rensa schema']] as const
 return {form,change,toggle,run,busy,plan,message,actions:actions.filter(([a])=>a==='clear'?version!==null&&stored:a!=='save'||version!==null)}
}
