import { randomUUID } from 'node:crypto'
import { authenticateMobile } from '@/lib/mobile/customerRuntime'
import { mobileChargingAvailable } from '@/lib/mobile/chargingAvailability'
import { readMobileAccessPolicy } from '@/lib/mobile/configRuntime'
import { ChargingServiceError, chargingPrivateHeaders } from '@/lib/charging/accountLink'
import type { MobileFeature } from '@/packages/mobile-foundation/src/mobileConfig'
import { mobileInstallationHeader, parseMobileInstallation } from '@/packages/mobile-foundation/src/mobileVersion'

export const chargingMobileReply = (status: number, body: unknown, requestId = randomUUID()) =>
  Response.json(body,{status,headers:{...chargingPrivateHeaders,'X-Request-ID':requestId}})

export async function readMobileCharging(request: Request,
  read: (subject: string, signal: AbortSignal, requestId: ReturnType<typeof randomUUID>) => Promise<unknown>,
  feature?: MobileFeature) {
  const requestId = randomUUID()
  const reply = (status: number, body: unknown) => chargingMobileReply(status, body, requestId)
  const installation = parseMobileInstallation(request.headers.get(mobileInstallationHeader))
  if (!mobileChargingAvailable(installation)) return reply(404,{error:'Mobilanslutningen är inte aktiverad.'})
  const match = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization') ?? '')
  if (!match) return reply(401,{error:'Logga in för att fortsätta.'})

  const signal = AbortSignal.any([request.signal,AbortSignal.timeout(15_000)])
  try {
    const subject = await authenticateMobile(match[1],signal)
    if (!subject) return reply(401,{error:'Din inloggning behöver förnyas.'})
    const policy = await readMobileAccessPolicy(installation)
    if (policy instanceof Response) {
      policy.headers.set('X-Request-ID', requestId)
      return policy
    }
    if (policy.config.chargingPaused) return reply(503, {
      code:'app_feature_maintenance', error:'Laddning är tillfälligt pausad i appen.',
    })
    if (feature && policy.config.features[feature] !== 'available') {
      const maintenance = policy.config.features[feature] === 'maintenance'
      return reply(maintenance ? 503 : 403,{
        code:maintenance ? 'app_feature_maintenance' : 'app_feature_disabled',
        error:'Funktionen är tillfälligt otillgänglig i appen.',
      })
    }
    return reply(200,{data:{charging:await read(subject,signal,requestId)}})
  } catch (error) {
    if (error instanceof ChargingServiceError) return reply(error.status,{code:error.code})
    return reply(503,{code:'charging_unavailable'})
  }
}
