import { verifyScheduledJobRequest } from '@/lib/integrations/auth'
import { customerMessagesEnabled } from '@/lib/customerPortal/customerMessages'
import { customerPushChannel, customerPushEnabled, processCustomerPush } from '@/lib/mobile/pushDelivery'
import { scopedSupabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!verifyScheduledJobRequest(request, process.env.CUSTOMER_PORTAL_OUTBOX_CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers })
  }
  if (!customerPushEnabled() || !customerMessagesEnabled()) return Response.json({ enabled: false }, { headers })
  const accessToken = process.env.GRIDEX_EXPO_PUSH_ACCESS_TOKEN?.trim()
  const channel = customerPushChannel()
  if (!accessToken || !channel) return Response.json({ error: 'Push provider unavailable' }, { status: 503, headers })
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
    const database = scopedSupabaseService(signal)
    const report = await processCustomerPush({ signal, accessToken, send: fetch,
      async seed() {
        const { data, error } = await database.rpc('gridex_seed_push_jobs', { p_channel: channel })
        if (error || typeof data !== 'number') throw new Error('Push queue unavailable')
        return data
      },
      async claim(receipts) {
        const { data, error } = await database.rpc('gridex_claim_push_jobs', { p_receipts: receipts, p_channel: channel })
        if (error || !Array.isArray(data)) throw new Error('Push claim unavailable')
        return data
      },
      async finish(job, outcome) {
        const next = outcome.next ? new Date(outcome.next).toISOString() : null
        const { data, error } = outcome.capacityRetry
          ? await database.rpc('gridex_finish_push_capacity_failure', { p_job: job.id, p_claim: job.claim, p_next: next })
          : await database.rpc('gridex_finish_push_job', {
            p_id: job.id, p_claim: job.claim, p_state: outcome.state, p_ticket: outcome.ticket ?? null,
            p_next: next, p_deactivate: outcome.deactivate ?? false,
          })
        if (error || data !== true) throw new Error('Push result unavailable')
      },
    })
    return Response.json(report, { headers })
  } catch { return Response.json({ error: 'Push delivery unavailable' }, { status: 503, headers }) }
}
