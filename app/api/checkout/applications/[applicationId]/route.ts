import { createHash } from 'node:crypto'
import { after, NextResponse } from 'next/server'
import { fetchOpsWebsiteApplicationStatus, isOpsError } from '@/lib/ops/client'
import { isWebsiteApplicationResultTokenShape, readWebsiteApplicationResultState } from '@/lib/website/applicationResultStore'
import { syncWebsiteSubmissionStatus } from '@/lib/website/submissionStore'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
) {
  const { applicationId } = await context.params
  const applicationNumber = applicationId.trim()
  const resultToken = new URL(request.url).searchParams.get('result_token')?.trim() ?? ''
  if (!applicationNumber || !/^[A-Za-z0-9_-]{3,200}$/.test(applicationNumber)) {
    return NextResponse.json({ error: { code: 'application_number_required' } }, { status: 400 })
  }
  if (!isWebsiteApplicationResultTokenShape(resultToken)) {
    return NextResponse.json({ error: { code: 'result_token_required' } }, { status: 400 })
  }

  const rate = await checkRateLimit(
    `website-application-status:${clientIpFromHeaders(new Headers(request.headers))}`,
    { limit: 1200, windowMs: 10 * 60_000 },
  )
  if (!rate.allowed) {
    const { code, init } = checkoutRateLimitResponse(rate)
    return NextResponse.json({ error: { code } }, init)
  }

  const receipt = await readWebsiteApplicationResultState(resultToken)
  if (receipt.status === 'storage_error') {
    return NextResponse.json({ error: { code: 'application_status_unavailable' } }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } })
  }
  if (receipt.status === 'expired') {
    return NextResponse.json({ error: { code: 'result_token_expired' } }, { status: 410 })
  }
  const stored = receipt.result
  if (!stored?.applicationNumber || stored.applicationNumber !== applicationNumber) {
    return NextResponse.json({ error: { code: 'application_not_found' } }, { status: 404 })
  }

  // Use the verified receipt's application, so unrelated customers sharing an IP do not share this quota.
  const applicationRate = await checkRateLimit(
    `website-application-status:application:${createHash('sha256').update(applicationNumber).digest('hex')}`,
    { limit: 120, windowMs: 10 * 60_000 },
  )
  if (!applicationRate.allowed) {
    const { code, init } = checkoutRateLimitResponse(applicationRate)
    return NextResponse.json({ error: { code } }, init)
  }
  try {
    const data = await fetchOpsWebsiteApplicationStatus(applicationNumber, { includeWebhookDiagnostics: false })
    after(() => syncWebsiteSubmissionStatus({
      receiptAttemptId: receipt.submissionAttemptId,
      opsApplicationNumber: data.application_number,
      opsStatus: data.status,
      sourceUpdatedAt: data.updated_at,
      opsWorkflowState: data.stage,
      opsCustomerNumber: data.customer_number,
      contractStatus: data.contract_status,
      supplierSwitchStatus: data.supplier_switch_status,
      snapshot: data.raw,
    }, AbortSignal.timeout(2_500)).catch((syncError) => {
      console.error('website_application_status_audit_sync_failed', {
        message: syncError instanceof Error ? syncError.message : 'unknown_error',
      })
    }))
    const { raw, ...publicData } = data
    void raw
    return NextResponse.json({ data: publicData }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    if (isOpsError(error) && error.status === 404) {
      return NextResponse.json({ error: { code: 'application_not_found' } }, { status: 404 })
    }
    return NextResponse.json(
      { error: { code: isOpsError(error) ? error.code ?? 'application_status_unavailable' : 'application_status_unavailable' } },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
}
