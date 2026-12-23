import { privateJsonResponse } from '@/lib/api/webBoundary'
import { oldestWaitingSupportReceiptAge, processPublicSupportReceipts } from '@/lib/customerPortal/publicSupportReceipts'
import { verifyCronBearer } from '@/lib/integrations/auth'
import { withAbort } from '@/lib/ops/httpSafety'
import { sendStaffInquiryAlert } from '@/lib/support/staffAlert'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(request: Request) {
  if (!verifyCronBearer(request)) {
    return privateJsonResponse({ error: 'Unauthorized' }, { status: 401 })
  }
  // Reserve time after the last send for its database receipt, the age
  // metric and the HTTP response, even if a transport ignores cancellation.
  const sendDeadline = AbortSignal.timeout(50_000)
  const batchDeadline = AbortSignal.timeout(54_000)
  const [receipts, alert] = await Promise.allSettled([
    withAbort(processPublicSupportReceipts(4, sendDeadline), batchDeadline),
    withAbort(sendStaffInquiryAlert(sendDeadline), batchDeadline),
  ])
  if (alert.status === 'rejected') {
    console.error('[public support alert] customer service was not notified', {
      message: alert.reason instanceof Error ? alert.reason.message : 'unknown',
    })
  }
  if (receipts.status === 'rejected') {
    return privateJsonResponse({ error: 'Bekräftelsekön kunde inte behandlas.' }, { status: 503 })
  }
  const oldestWaitingAgeMs = await withAbort(oldestWaitingSupportReceiptAge(), AbortSignal.timeout(3_000)).catch(() => {
    console.error('[public support receipts] queue age unavailable')
    return null
  })
  console.info('[public support receipts] processed batch', { ...receipts.value, oldestWaitingAgeMs })
  if (alert.status === 'rejected') {
    return privateJsonResponse({ error: 'Kundservice kunde inte meddelas om nya förfrågningar.' }, { status: 503 })
  }
  return privateJsonResponse({ ok: true, ...receipts.value, oldestWaitingAgeMs, staffAlerted: alert.value.alerted })
}

export async function GET(request: Request) { return POST(request) }
