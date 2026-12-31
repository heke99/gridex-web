import { reviewForBundle } from '@/lib/website/orderConfirmation'
import { NextResponse } from 'next/server'
import { fetchOpsWebsiteLegalBundle, getOpsClientStatus, isOpsError } from '@/lib/ops/client'
import { toBrowserLegalBundle } from '@/lib/website/publicDtos'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  const references = new URL(request.url).searchParams.getAll('offer_reference')
  const offerReference = references[0]?.trim()
  if (references.length !== 1 || !offerReference || offerReference.length > 180) {
    return NextResponse.json(
      {
        error: {
          code: 'offer_reference_required',
          message: 'Ange en giltig erbjudandereferens.',
          field: 'offer_reference',
          retryable: false,
          request_id: crypto.randomUUID(),
        },
      },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
  const rate = await checkRateLimit(`legal-bundle:${clientIpFromHeaders(request.headers)}`, { limit: 60, windowMs: 10 * 60_000 })
  if (!rate.allowed) {
    const { code, init } = checkoutRateLimitResponse(rate)
    return NextResponse.json({ error: { code } }, init)
  }
  const status = getOpsClientStatus()
  if (!status.configured) {
    return NextResponse.json({ error: 'Juridiska underlag kan inte hämtas just nu.' }, { status: 503 })
  }
  try {
    const bundle = await fetchOpsWebsiteLegalBundle(offerReference)
    const data = { ...toBrowserLegalBundle(bundle), orderReview: reviewForBundle(bundle) }
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return NextResponse.json(
      {
        error: {
          code: isOpsError(error) ? error.code ?? 'legal_bundle_failed' : 'legal_bundle_failed',
          message: 'Juridiska underlag kan inte hämtas just nu.',
          retryable: isOpsError(error) ? error.retryable : true,
          request_id: isOpsError(error) ? error.requestId ?? crypto.randomUUID() : crypto.randomUUID(),
        },
      },
      { status: isOpsError(error) ? error.status : 502 },
    )
  }
}
