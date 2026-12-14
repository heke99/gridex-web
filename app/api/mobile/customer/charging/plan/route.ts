import {chargingMobileReply,readMobileCharging} from '@/lib/mobile/chargingRead'
import {ChargingServiceError} from '@/lib/charging/accountLink'
import {planFor} from '@/lib/charging/plan'
export async function POST(request:Request){
 if(request.headers.get('content-type')?.split(';')[0]!=='application/json'||Number(request.headers.get('content-length'))>2048)
   return chargingMobileReply(400,{error:'Ogiltig laddplan.'})
 return readMobileCharging(request,async(subject,signal)=>planFor(subject,await readPlan(request),signal))
}

async function readPlan(request:Request){
 const reader=request.body?.getReader()
 const bytes=new Uint8Array(2048)
 let size=0
 try{
   if(!reader)throw Error()
   while(true){
     const {done,value}=await reader.read()
     if(done)break
     if(size+value.length>bytes.length){void reader.cancel();throw Error()}
     bytes.set(value,size)
     size+=value.length
   }
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)))
 }catch{throw new ChargingServiceError(400,'invalid_plan')}
}
