import {callChargingService,chargingLinkEnabled,ChargingServiceError} from './accountLink'
export async function planFor(subject:string,input:unknown,signal?:AbortSignal){
 if(!chargingLinkEnabled()||process.env.GRIDEX_PLAN_PILOT!=='true')throw new ChargingServiceError(404,'charging_item_not_found')
 if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input))>2048)
   throw new ChargingServiceError(400,'invalid_plan')
 const action=(input as {action?:unknown}).action
 const extended=process.env.GRIDEX_PLAN_EXCEPTIONS==='true'&&['load','preview','exception'].includes(String(action))
 return callChargingService(subject,'energy.plan',extended?'/v1/gridex/charging/plan/v2':'/v1/gridex/charging/plan',input,signal)
}
