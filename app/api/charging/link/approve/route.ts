import { cookies } from 'next/headers'
import { getPortalSession } from '@/lib/customerPortal/service'
import { chargingHttpsOrigin, chargingLinkCookie, chargingLinkEnabled, chargingPrivateHeaders, isLinkCode } from '@/lib/charging/accountLink'

function reply(status: number, code?: string) {
  return Response.json(code ? {code} : {}, {status,headers:chargingPrivateHeaders})
}

export async function POST(request: Request) {
  if (!chargingLinkEnabled()) return reply(404)
  try {
    const web = chargingHttpsOrigin(process.env.GRIDEX_CHARGING_WEB_ORIGIN)
    if (request.headers.get('origin') !== web || chargingHttpsOrigin(process.env.GRIDEX_CHARGING_PORTAL_ORIGIN) !== web) return reply(403)
    const authorization = request.headers.get('authorization') ?? ''
    if (!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(authorization)) return reply(401)
    const cookie = (await cookies()).get(chargingLinkCookie)?.value
    if (!isLinkCode(cookie) || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(409)
    const raw = await request.text()
    if (raw.length > 100 || JSON.parse(raw)?.attempt !== cookie) return reply(409)
    const session = await getPortalSession().catch(() => null)
    if (!session?.user.email_confirmed_at || session.user.is_anonymous) return reply(401)
    const api = chargingHttpsOrigin(process.env.GRIDEX_CHARGING_API_ORIGIN)
    const response = await fetch(api+'/v1/gridex/customer-link/approve',{
      method:'POST', headers:{authorization,'content-type':'application/json'}, body:JSON.stringify({attempt:cookie}),
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
    })
    if (!response.ok) return reply([401,403,409,429].includes(response.status) ? response.status : 503)
    const data = await response.json()
    return isLinkCode(data?.code) ? reply(200,data.code) : reply(503)
  } catch (error) {
    return reply(error instanceof SyntaxError ? 400 : 503)
  }
}
