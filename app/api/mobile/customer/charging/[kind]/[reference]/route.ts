import { loadChargingDetail } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'
import { customerAppTarget, isChargingAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'

export async function GET(request: Request, {params}: {params:Promise<{kind:string;reference:string}>}) {
  const {kind, reference} = await params
  const section = kind === 'sessions' ? 'laddsession' : kind === 'orders' ? 'laddorder' : ''
  const target = customerAppTarget(section, reference)
  if (!target || !isChargingAppTarget(target)) return chargingMobileReply(404,{code:'charging_item_not_found'})
  if (new URL(request.url).search) return chargingMobileReply(400,{error:'Otillåtna parametrar.'})
  return readMobileCharging(request,(subject,signal,requestId) => loadChargingDetail(subject,target,signal,requestId))
}
