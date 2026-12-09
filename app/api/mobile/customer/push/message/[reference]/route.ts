import { authenticateMobile } from '@/lib/mobile/customerRuntime'
import { withMobileFeature } from '@/lib/mobile/configRuntime'
import { customerInboxRecipientId, customerMessagesEnabled } from '@/lib/customerPortal/customerMessages'
import { scopedSupabaseService } from '@/lib/supabase/service'
import { notificationAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }
const errorReply = (status: number, error: string) => Response.json({ error }, { status, headers })

export async function GET(request: Request, context: { params: Promise<{ reference: string }> }) {
  const id = customerInboxRecipientId((await context.params).reference)
  if (!id || !customerMessagesEnabled() || process.env.GRIDEX_MOBILE_API_ENABLED !== 'true') return errorReply(404, 'Meddelandet är inte tillgängligt.')
  return withMobileFeature('inbox', async req => {
    const bearer = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(req.headers.get('authorization') ?? '')?.[1]
    if (!bearer) return errorReply(401, 'Logga in för att fortsätta.')
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(8_000)])
    try {
      const subject = await authenticateMobile(bearer, signal)
      if (!subject) return errorReply(401, 'Logga in för att fortsätta.')
      const { data, error } = await scopedSupabaseService(signal).rpc('gridex_customer_push_target', { p_user: subject, p_recipient: id })
        .maybeSingle<{ target_type: string | null; target_reference: string | null }>()
      if (error) throw new Error('Inbox reference unavailable')
      if (!data) return errorReply(404, 'Meddelandet är inte tillgängligt.')
      const target = notificationAppTarget(data.target_type, data.target_reference) ?? { section: 'inkorg' }
      return Response.json({ target }, { headers })
    } catch { return errorReply(503, 'Meddelandet kunde inte hämtas.') }
  })(request)
}
