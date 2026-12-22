import { privateJsonResponse } from '@/lib/api/webBoundary'
import { oldestWaitingSupportReceiptAge, processPublicSupportReceipts } from '@/lib/customerPortal/publicSupportReceipts'
import { verifyCronBearer } from '@/lib/integrations/auth'
import { sendStaffInquiryAlert } from '@/lib/support/staffAlert'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(request: Request) {
  if (!verifyCronBearer(request)) {
    return privateJsonResponse({ error: 'Unauthorized' }, { status: 401 })
  }
  // Four sequential provider calls leave room for database I/O. Unclaimed
  // receipts stay queued for the next scheduled run. The staff alert runs
  // beside them, so neither can delay or stop the other.
  const [receipts, alert] = await Promise.allSettled([processPublicSupportReceipts(4), sendStaffInquiryAlert()])
  if (alert.status === 'rejected') {
    console.error('[public support alert] customer service was not notified', {
      message: alert.reason instanceof Error ? alert.reason.message : 'unknown',
    })
  }
  if (receipts.status === 'rejected') {
    return privateJsonResponse({ error: 'Bekräftelsekön kunde inte behandlas.' }, { status: 503 })
  }
  const oldestWaitingAgeMs = await oldestWaitingSupportReceiptAge().catch(() => {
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
