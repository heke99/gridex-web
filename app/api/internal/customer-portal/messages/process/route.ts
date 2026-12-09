import { verifyScheduledJobRequest } from '@/lib/integrations/auth'
import { customerMessagesEnabled } from '@/lib/customerPortal/customerMessages'
import { scopedSupabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!verifyScheduledJobRequest(request, process.env.CUSTOMER_PORTAL_OUTBOX_CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers })
  }
  if (!customerMessagesEnabled()) return Response.json({ enabled: false }, { headers })
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
    const { data, error } = await scopedSupabaseService(signal).rpc('gridex_deliver_customer_messages').single()
    if (error || !data) throw new Error('Queue unavailable')
    return Response.json({ enabled: true, data }, { headers })
  } catch {
    return Response.json({ error: 'Customer message queue unavailable' }, { status: 503, headers })
  }
}
