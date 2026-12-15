import { chargingOptions, loadChargingHomeSettlements } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'
import { isChargingMonth, isChargingOverviewId } from '@/packages/mobile-foundation/src/chargingOverview'

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const subscriptions = query.getAll('subscription')
  const [subscription] = subscriptions
  if (subscriptions.length !== 1 || !isChargingOverviewId(subscription)) {
    return chargingMobileReply(400,{error:'Ett giltigt laddkonto och abonnemang krävs.'})
  }
  query.delete('subscription')
  const options = chargingOptions(query)
  if (!options?.account || (options.cursor !== null && !isChargingMonth(options.cursor))) {
    return chargingMobileReply(400,{error:'Ett giltigt laddkonto och abonnemang krävs.'})
  }
  const { account, cursor } = options
  return readMobileCharging(request, (subject, signal, requestId) =>
    loadChargingHomeSettlements(subject, {account,subscription:subscription.toLowerCase(),cursor}, signal, requestId))
}
