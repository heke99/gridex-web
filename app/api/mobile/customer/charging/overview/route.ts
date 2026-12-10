import { mobileChargingAvailable } from '@/lib/mobile/chargingAvailability'
import { mobileInstallationHeader, parseMobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'
import { authenticateMobile } from '@/lib/mobile/customerRuntime'
import { ChargingServiceError, chargingOptions, chargingPrivateHeaders, loadChargingOverview } from '@/lib/charging/accountLink'

const reply = (status: number, body: unknown) => Response.json(body,{status,headers:chargingPrivateHeaders})

export async function GET(request: Request) {
  if (!mobileChargingAvailable(parseMobileInstallation(request.headers.get(mobileInstallationHeader)))) {
    return reply(404,{error:'Mobilanslutningen är inte aktiverad.'})
  }
  const options = chargingOptions(new URL(request.url).searchParams)
  if (!options) return reply(400,{error:'Otillåtna parametrar.'})
  const match = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization') ?? '')
  if (!match) return reply(401,{error:'Logga in för att fortsätta.'})

  const signal = AbortSignal.any([request.signal,AbortSignal.timeout(15_000)])
  try {
    const subject = await authenticateMobile(match[1],signal)
    if (!subject) return reply(401,{error:'Din inloggning behöver förnyas.'})
    return reply(200,{data:{charging:await loadChargingOverview(subject,options,signal)}})
  } catch (error) {
    if (error instanceof ChargingServiceError) return reply(error.status,{code:error.code})
    return reply(503,{code:'charging_unavailable'})
  }
}
