import { authenticateMobile } from '@/lib/mobile/customerRuntime'
import { mobileChargingAvailable } from '@/lib/mobile/chargingAvailability'
import { readMobileAccessPolicy } from '@/lib/mobile/configRuntime'
import { ChargingServiceError, chargingPrivateHeaders } from '@/lib/charging/accountLink'
import { mobileInstallationHeader, parseMobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'

export const chargingMobileReply = (status: number, body: unknown) =>
  Response.json(body,{status,headers:chargingPrivateHeaders})

export async function readMobileCharging(request: Request, read: (subject: string, signal: AbortSignal) => Promise<unknown>) {
  const installation = parseMobileInstallation(request.headers.get(mobileInstallationHeader))
  if (!mobileChargingAvailable(installation)) return chargingMobileReply(404,{error:'Mobilanslutningen är inte aktiverad.'})
  const match = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization') ?? '')
  if (!match) return chargingMobileReply(401,{error:'Logga in för att fortsätta.'})

  const signal = AbortSignal.any([request.signal,AbortSignal.timeout(15_000)])
  try {
    const subject = await authenticateMobile(match[1],signal)
    if (!subject) return chargingMobileReply(401,{error:'Din inloggning behöver förnyas.'})
    const policy = await readMobileAccessPolicy(installation)
    if (policy instanceof Response) return policy
    return chargingMobileReply(200,{data:{charging:await read(subject,signal)}})
  } catch (error) {
    if (error instanceof ChargingServiceError) return chargingMobileReply(error.status,{code:error.code})
    return chargingMobileReply(503,{code:'charging_unavailable'})
  }
}
