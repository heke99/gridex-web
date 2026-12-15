import { chargingOptions, loadChargingOrders } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'

export async function GET(request: Request) {
  const options = chargingOptions(new URL(request.url).searchParams)
  if (!options?.account) return chargingMobileReply(400,{error:'Ett giltigt laddkonto krävs.'})
  const {account,cursor} = options

  return readMobileCharging(request, (subject, signal, requestId) => loadChargingOrders(subject, {account,cursor}, signal, requestId))
}
