import { CHECKOUT_STREET_TOO_LONG, normalizeCheckoutStreet } from '@/lib/website/checkoutAddress'
import { observeApiOperation } from '@/lib/observability/apiPerformance'
import { NextResponse } from 'next/server'
import { opsRetryAfterHeaders } from '@/lib/ops/errors'
import { fetchOpsPublicContractsSnapshot, isOpsError } from '@/lib/ops/client'
import { contractSupportsCustomerType, parseWebsiteCustomerType } from '@/lib/website/customerType'
import { validateCanonicalWebsiteQuote } from '@/lib/website/canonicalQuoteValidation'
import { parseRequestedStartSelection, PAST_REQUESTED_START_MESSAGE } from '@/lib/website/requestedStart'
import { readWebJson } from '@/lib/api/webBoundary'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'
import { MAX_WEBSITE_PRICING_TOKEN_LENGTH, verifyWebsitePricingQuote } from '@/lib/website/pricingQuote'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function text(value: unknown, max = 12_000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

async function handlePost(req: Request) {
  const rate = await checkRateLimit(`quote-validate:${clientIpFromHeaders(req.headers)}`, { limit: 30, windowMs: 10 * 60_000 })
  if (!rate.allowed) {
    const { code, init } = checkoutRateLimitResponse(rate)
    return NextResponse.json({ error: { code } }, init)
  }
  const parsedBody = await readWebJson<unknown>(req)
  if (!parsedBody.ok) return parsedBody.response
  if (!parsedBody.value || typeof parsedBody.value !== 'object' || Array.isArray(parsedBody.value)) {
    return NextResponse.json({ ok: false, error: { code: 'invalid_quote' } }, { status: 400 })
  }
  const body = parsedBody.value as Record<string, unknown>
  const pricingToken = body.pricing_token
  if (typeof pricingToken === 'string' && pricingToken.length > MAX_WEBSITE_PRICING_TOKEN_LENGTH) {
    return NextResponse.json({ ok: false, error: { code: 'pricing_token_too_long', field: 'pricing_token' } }, { status: 400 })
  }
  if (typeof pricingToken !== 'string' || !verifyWebsitePricingQuote(pricingToken).ok) {
    return NextResponse.json({ ok: false, error: { code: 'invalid_quote' } }, { status: 400 })
  }
  const customerType = parseWebsiteCustomerType(body?.customer_type)
  const offerReference = text(body?.offer_reference, 180)
  const postalCode = text(body?.postal_code, 20).replace(/\s+/g, '')
  const city = text(body?.city, 180)
  const address = normalizeCheckoutStreet(body?.address)
  if (address === null) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'address', message: CHECKOUT_STREET_TOO_LONG } }, { status: 400 })
  }
  const estimatedMonthlyKwh = Number(body?.estimated_monthly_kwh)
  const annualConsumptionKwh = Number(body?.annual_consumption_kwh)
  const requestedStart = parseRequestedStartSelection({
    mode: body?.requested_start_mode,
    requestedDate: body?.requested_start_date,
  })

  if (!customerType) {
    return NextResponse.json({ ok: false, error: { code: 'validation_error', field: 'customer_type' } }, { status: 400 })
  }
  if (!requestedStart.ok) {
    return NextResponse.json({ ok: false, error: { code: 'validation_error', field: requestedStart.code.startsWith('requested_start_mode') ? 'requested_start_mode' : 'requested_start_date', ...(requestedStart.code === 'requested_start_date_past' ? { message: PAST_REQUESTED_START_MESSAGE } : {}) } }, { status: 400 })
  }

  if (!offerReference || !/^\d{5}$/.test(postalCode) || !city || !address ||
      !Number.isFinite(estimatedMonthlyKwh) || estimatedMonthlyKwh <= 0 ||
      !Number.isFinite(annualConsumptionKwh) || annualConsumptionKwh <= 0) {
    return NextResponse.json({ ok: false, error: { code: 'invalid_request' } }, { status: 400 })
  }

  try {
    // Revalidate with OPS on every check. An authenticated304 confirms the
    // unchanged representation; errors must never fall back to cached prices.
    const { contracts } = await fetchOpsPublicContractsSnapshot(customerType, { allowStaleFallback: false, signal: req.signal })
    req.signal.throwIfAborted()
    const contract = contracts.find((item) => item.offer_reference === offerReference)
    if (!contract || !contractSupportsCustomerType(contract.customer_types, customerType)) {
      return NextResponse.json({ ok: false, error: { code: 'offer_not_available' } }, { status: 409 })
    }
    const result = await validateCanonicalWebsiteQuote({
      pricingToken,
      pricingSnapshotReference: text(body?.pricing_snapshot_reference, 180) || null,
      resolutionToken: text(body?.resolution_token),
      contract,
      customerType,
      estimatedMonthlyKwh,
      annualConsumptionKwh,
      requestedStartMode: requestedStart.value.mode,
      requestedStartDate: requestedStart.value.requestedDate,
      location: { postalCode, city, address },
    }, { signal: req.signal })
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: { code: result.reason } }, { status: 409 })
    }
    return NextResponse.json({
      ok: true,
      quote_reference: result.value.quote.ops_quote_reference,
      pricing_snapshot_reference: result.value.quote.pricing_snapshot_reference,
      resolution_id: result.value.area.resolutionId,
      created_at: result.value.quote.created_at,
      valid_until: result.value.opsValidation.valid_until,
    })
  } catch (error) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    const status = isOpsError(error) && error.status >= 400 && error.status < 500 ? error.status : 503
    const code = isOpsError(error) && error.code
      ? error.code
      : 'ops_quote_validation_unavailable'
    return NextResponse.json({
      ok: false,
      error: { code },
      request_id: isOpsError(error) ? error.requestId : null,
      correlation_id: isOpsError(error) ? error.correlationId : null,
    }, {
      status,
      headers: { 'Cache-Control': 'private, no-store', ...opsRetryAfterHeaders(error) },
    })
  }
}

export async function POST(request: Request) {
  return observeApiOperation('quote_validation', () => handlePost(request))
}
