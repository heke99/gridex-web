import {chargingMobileReply,readMobileCharging} from '@/lib/mobile/chargingRead'
import {planFor} from '@/lib/charging/plan'
export async function POST(request:Request){
 if(request.headers.get('content-type')?.split(';')[0]!=='application/json'||Number(request.headers.get('content-length'))>2048)
   return chargingMobileReply(400,{error:'Ogiltig laddplan.'})
 return readMobileCharging(request,async(subject,signal)=>planFor(subject,await request.json(),signal))
}
