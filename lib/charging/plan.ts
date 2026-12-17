import {callChargingService,chargingLinkEnabled,ChargingServiceError} from './accountLink'
export async function planFor(subject:string,input:unknown,signal?:AbortSignal){
 if(!chargingLinkEnabled())throw new ChargingServiceError(404,'charging_item_not_found')
 if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input))>2048)
   throw new ChargingServiceError(400,'invalid_plan')
 const {apiVersion,...payload}=input as Record<string,unknown>
 const action=payload.action
 if(apiVersion!==undefined&&apiVersion!==2)throw new ChargingServiceError(400,'invalid_plan')
 if(action==='batterySites'||action==='siteBattery'){
   if(apiVersion!==2||process.env.GRIDEX_INDEPENDENT_BATTERY!=='true')throw new ChargingServiceError(404,'charging_item_not_found')
   return callChargingService(subject,'energy.plan','/v1/gridex/charging/battery-sites/v2',payload,signal)
 }
 if(apiVersion===2&&action==='battery'&&process.env.GRIDEX_BATTERY_PREVIEW==='true')
   return callChargingService(subject,'energy.plan','/v1/gridex/charging/battery/v2',payload,signal)
 if(process.env.GRIDEX_PLAN_PILOT!=='true'||action==='battery')throw new ChargingServiceError(404,'charging_item_not_found')
 if(typeof action==='string'&&action.startsWith('family')){
   if(apiVersion!==2||process.env.GRIDEX_FAMILY_DEPARTURES!=='true'||process.env.GRIDEX_PLAN_EXCEPTIONS!=='true')
     throw new ChargingServiceError(404,'charging_item_not_found')
   return callChargingService(subject,'energy.plan','/v1/gridex/charging/plan/v2',payload,signal)
 }
 const extended=apiVersion===2&&process.env.GRIDEX_PLAN_EXCEPTIONS==='true'&&['nextDeparture','load','preview','exception','notices','rules'].includes(String(action))
 if((action==='nextDeparture'||action==='exception'||action==='notices'||action==='rules')&&!extended)throw new ChargingServiceError(404,'charging_item_not_found')
 try{
   return await callChargingService(subject,'energy.plan',extended?'/v1/gridex/charging/plan/v2':'/v1/gridex/charging/plan',payload,signal)
 }catch(error){
   if(error instanceof ChargingServiceError&&error.code==='schedule_site_required')
     return {account:payload.account,vehicle:payload.vehicle,siteConflict:true}
   throw error
 }
}
