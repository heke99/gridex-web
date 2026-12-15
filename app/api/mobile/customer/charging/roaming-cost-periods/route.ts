import { chargingOptions, loadChargingFleetCosts } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'
import { isChargingFleetMonth } from '@/packages/mobile-foundation/src/chargingOverview'

export async function GET(request: Request) {
  const options = chargingOptions(new URL(request.url).searchParams)
  if (!options?.account || (options.cursor !== null && !isChargingFleetMonth(options.cursor))) {
    return chargingMobileReply(400,{error:'Ett giltigt laddkonto och en giltig period krävs.'})
  }
  const {account,cursor} = options

  return readMobileCharging(request, (subject, signal, requestId) => loadChargingFleetCosts(subject, {account,cursor}, signal, requestId))
}
