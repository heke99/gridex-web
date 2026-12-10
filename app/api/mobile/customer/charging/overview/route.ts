import { chargingOptions, loadChargingOverview } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'

export async function GET(request: Request) {
  const options = chargingOptions(new URL(request.url).searchParams)
  if (!options) return chargingMobileReply(400,{error:'Otillåtna parametrar.'})
  return readMobileCharging(request,(subject,signal,requestId) => loadChargingOverview(subject,options,signal,requestId))
}
