import { authenticateMobile } from '@/lib/mobile/customerRuntime'
import { withMobileFeature } from '@/lib/mobile/configRuntime'
import { customerPushChannel, customerPushEnabled } from '@/lib/mobile/pushDelivery'
import { readBoundedBytes } from '@/lib/ops/httpSafety'
import { scopedSupabaseService } from '@/lib/supabase/service'
import { parsePushRegistration } from '@/packages/mobile-foundation/src/customerPush'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const reply = (status: number, error: string) => Response.json({ error }, { status, headers })

export async function POST(request: Request) {
  if (process.env.GRIDEX_MOBILE_API_ENABLED !== 'true') return reply(404, 'Aviseringar är inte aktiverade.')
  if (new URL(request.url).search || !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return reply(400, 'Ogiltig installationsbegäran.')
  }
  const token = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return reply(401, 'Logga in för att fortsätta.')
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
  try {
    const subject = await authenticateMobile(token, signal)
    if (!subject) return reply(401, 'Logga in för att fortsätta.')
    let registration
    try {
      const body = await readBoundedBytes(new Response(request.body, { headers: request.headers }), 2048, signal)
      registration = parsePushRegistration(JSON.parse(new TextDecoder().decode(body)))
    } catch { return reply(400, 'Ogiltig installationsbegäran.') }
    if (!registration) return reply(400, 'Ogiltig installationsbegäran.')
    const update = async () => {
      const { data, error } = await scopedSupabaseService(signal).rpc('gridex_set_push_installation', {
        p_id: registration.installationId, p_user: subject, p_generation: registration.generation,
        p_token: registration.token, p_channel: registration.channel, p_platform: registration.platform,
      })
      if (error) throw new Error('Installation unavailable')
      if (data !== true) return reply(409, 'Installationen kunde inte uppdateras.')
      return Response.json({ accepted: true }, { headers })
    }
    if (registration.token === null) return await update()
    if (!customerPushEnabled() || registration.channel !== customerPushChannel()) return reply(404, 'Aviseringar är inte aktiverade.')
    return await withMobileFeature('inbox', update)(request)
  } catch { return reply(503, 'Aviseringsinställningen kunde inte bekräftas.') }
}
