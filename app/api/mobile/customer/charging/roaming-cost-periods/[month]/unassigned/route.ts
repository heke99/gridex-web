import { chargingOptions, loadChargingFleetUnassignedCosts } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'
import { isChargingFleetMonth } from '@/packages/mobile-foundation/src/chargingOverview'

export async function GET(request: Request, { params }: { params: Promise<{month: string}> }) {
  const { month } = await params
  const options = chargingOptions(new URL(request.url).searchParams)
  if (!isChargingFleetMonth(month) || !options?.account) {
    return chargingMobileReply(400,{error:'Ett giltigt laddkonto och en giltig period krävs.'})
  }
  const { account, cursor } = options
  return readMobileCharging(request, (subject, signal, requestId) =>
    loadChargingFleetUnassignedCosts(subject,{account,month,cursor},signal,requestId))
}
