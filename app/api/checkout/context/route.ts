import { CHECKOUT_STREET_TOO_LONG, normalizeCheckoutStreet } from '@/lib/website/checkoutAddress'
import { NextResponse } from 'next/server'
import { fetchOpsPublicContractsSnapshot } from '@/lib/ops/client'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'
import { contractSupportsCustomerType, parseWebsiteCustomerType } from '@/lib/website/customerType'
import { createWebsiteCheckoutContext, prepareWebsiteCheckoutHandoff, readWebsiteCheckoutHandoff, type WebsiteCheckoutIntent } from '@/lib/website/checkoutContextStore'
import { checkoutHandoffContext } from '@/lib/website/checkoutHandoffContext'
import { MAX_WEBSITE_PRICING_TOKEN_LENGTH } from '@/lib/website/pricingQuote'
import { validateCanonicalWebsiteQuote } from '@/lib/website/canonicalQuoteValidation'
import { QUOTE_NOTICE_MISSING } from '@/lib/website/priceOptionTerms'
import { buildPublicContractDisplay } from '@/lib/website/publicContractDisplay'
import { parseRequestedStartSelection, PAST_REQUESTED_START_MESSAGE } from '@/lib/website/requestedStart'
import {
  consumptionProfileMatchesMonthlyKwh,
  normalizeWebsiteConsumptionProfile,
} from '@/lib/website/consumptionEstimator'
import { readWebJson } from '@/lib/api/webBoundary'
import { matchesGridexWebsiteCheckoutPolicy } from '@/lib/website/checkoutPolicy'
import { observeApiOperation, observeCheckoutStep } from '@/lib/observability/apiPerformance'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'


function text(value: unknown, max = 180): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

async function handlePost(req: Request) {
  const rateLimit = await checkRateLimit(
    `website-checkout-context:${clientIpFromHeaders(new Headers(req.headers))}`,
    { limit: 12, windowMs: 10 * 60_000 },
  )
  if (!rateLimit.allowed) {
    const { code, init } = checkoutRateLimitResponse(rateLimit)
    const error = code === 'rate_limit_unavailable'
      ? 'Teckningen är tillfälligt otillgänglig. Försök igen om en stund.'
      : 'För många försök. Vänta en stund och försök igen.'
    return NextResponse.json({ error }, init)
  }

  const parsedBody = await readWebJson<Record<string, unknown>>(req)
  if (!parsedBody.ok) return parsedBody.response
  const body = parsedBody.value
  const customerType = parseWebsiteCustomerType(body?.customer_type)
  const requestedStart = parseRequestedStartSelection({
    mode: body?.requested_start_mode,
    requestedDate: body?.requested_start_date,
  })
  const offerReference = text(body?.offer_reference)
  const quoteToken = typeof body?.pricing_token === 'string' ? body.pricing_token : ''
  if (quoteToken.length > MAX_WEBSITE_PRICING_TOKEN_LENGTH) {
    return NextResponse.json({ error: { code: 'pricing_token_too_long', field: 'pricing_token' } }, { status: 400 })
  }
  const postalCode = text(body?.postal_code, 20).replace(/\s+/g, '')
  const city = text(body?.city)
  const address = normalizeCheckoutStreet(body?.address)
  if (address === null) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'address', message: CHECKOUT_STREET_TOO_LONG } }, { status: 400 })
  }
  const resolutionToken = text(body?.resolution_token, 12_000)
  const estimatedMonthlyKwh = Number(body?.estimated_monthly_kwh)
  const annualConsumptionKwh = Number(body?.annual_consumption_kwh)
  const pricingSnapshotReference = text(body?.pricing_snapshot_reference, 180)
  const consumptionProfile = normalizeWebsiteConsumptionProfile(body?.consumption_profile)
  const quoteAttemptId = text(body?.quote_attempt_id, 80)

  if (!customerType) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'customer_type' } }, { status: 400 })
  }
  if (!requestedStart.ok) {
    return NextResponse.json({ error: { code: 'validation_error', field: requestedStart.code.startsWith('requested_start_mode') ? 'requested_start_mode' : 'requested_start_date', ...(requestedStart.code === 'requested_start_date_past' ? { message: PAST_REQUESTED_START_MESSAGE } : {}) } }, { status: 400 })
  }

  if (
    !offerReference ||
    !quoteToken ||
    !/^\d{5}$/.test(postalCode) ||
    !city ||
    !address ||
    !resolutionToken ||
    !Number.isFinite(estimatedMonthlyKwh) ||
    estimatedMonthlyKwh < 1 ||
    estimatedMonthlyKwh > 200000 ||
    !Number.isFinite(annualConsumptionKwh) ||
    annualConsumptionKwh < 1 ||
    annualConsumptionKwh > 2_400_000 ||
    !consumptionProfile ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quoteAttemptId) ||
    !consumptionProfileMatchesMonthlyKwh(consumptionProfile, estimatedMonthlyKwh) ||
    Math.abs(consumptionProfile.annual_kwh - annualConsumptionKwh) > 0.001
  ) {
    return NextResponse.json({ error: 'Prisberäkningen är ofullständig.' }, { status: 400 })
  }

  const location = { postalCode, city, address }
  const intent: WebsiteCheckoutIntent = {
    customerType, selectedOffer: offerReference, quoteAttemptId, consumptionProfile, location, resolutionToken,
    requestedStartMode: requestedStart.value.mode, requestedStartDate: requestedStart.value.requestedDate ?? null,
  }
  const reply = (token: string) => NextResponse.json({ checkout_token: token }, { headers: { 'Cache-Control': 'private, no-store' } })
  const timeout = AbortSignal.timeout(15_000)
  const signal = AbortSignal.any([req.signal, timeout])
  try {
    const stored = await observeCheckoutStep('handoff_lookup', () => readWebsiteCheckoutHandoff(intent, signal))
    const storedPreview = stored?.context.pricingPreview
    if (stored && storedPreview?.pricing_token === quoteToken &&
      (!pricingSnapshotReference || storedPreview.pricing_snapshot_reference === pricingSnapshotReference) &&
      Math.abs(storedPreview.kwh - estimatedMonthlyKwh) <= 0.001) return reply(stored.token)

    const { contracts } = await observeCheckoutStep('checkout_catalogue', () =>
      fetchOpsPublicContractsSnapshot(customerType, { allowStaleFallback: false, signal }))
    const contract = contracts.find((item) => item.offer_reference === offerReference)
    if (
      !contract ||
      !buildPublicContractDisplay(contract).onlineReady ||
      !contractSupportsCustomerType(contract.customer_types, customerType)
    ) {
      return NextResponse.json({ error: 'Det valda avtalet är inte tillgängligt för kundtypen.' }, { status: 409 })
    }
    const verified = await observeCheckoutStep('checkout_quote_validation', () => validateCanonicalWebsiteQuote({
      pricingToken: quoteToken,
      pricingSnapshotReference,
      resolutionToken,
      contract,
      customerType,
      estimatedMonthlyKwh,
      annualConsumptionKwh,
      requestedStartMode: requestedStart.value.mode,
      requestedStartDate: requestedStart.value.requestedDate,
      location,
    }, { signal, audit: 'checkout-context' }))
    if (!verified.ok) {
      if (verified.reason === 'quote_notice_missing') {
        return NextResponse.json({ error: QUOTE_NOTICE_MISSING, code: verified.reason }, { status: 409 })
      }
      return NextResponse.json({ error: 'Prisunderlaget kunde inte kontrolleras automatiskt. Försök igen.' }, { status: 409 })
    }
    if (
      verified.value.displayedQuote.version >= 5 &&
      verified.value.displayedQuote.quote_attempt_id !== quoteAttemptId
    ) {
      return NextResponse.json(
        { error: 'Prisförsöket matchar inte den signerade prisberäkningen.', code: 'quote_attempt_mismatch' },
        { status: 409 },
      )
    }
    if (!matchesGridexWebsiteCheckoutPolicy(verified.value.quote)) {
      return NextResponse.json(
        { error: 'De valda avtalsinställningarna kunde inte kontrolleras automatiskt.', code: 'checkout_policy_changed' },
        { status: 409 },
      )
    }

    signal.throwIfAborted()
    const context = checkoutHandoffContext({ ...intent, resolutionToken: verified.value.resolutionToken }, verified.value.quote, verified.value.pricingToken,
      verified.value.area, verified.value.currentResolutionToken)
    const prepared = await observeCheckoutStep('handoff_storage', () =>
      prepareWebsiteCheckoutHandoff(intent, context, verified.value.verification, signal))
    if (prepared && prepared.context.pricingPreview.pricing_token !== verified.value.pricingToken) {
      return NextResponse.json({ error: 'Prisförsöket är kopplat till ett annat underlag. Räkna om priset.', code: 'quote_attempt_mismatch' }, { status: 409 })
    }
    return reply(prepared?.token ?? await createWebsiteCheckoutContext(context, verified.value.verification))
  } catch (error) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    if (timeout.aborted) return NextResponse.json({ error: 'Teckningslänken kunde inte bekräftas i tid. Försök igen med samma prisunderlag.', code: 'checkout_handoff_timeout' }, { status: 503 })
    console.error('[website checkout context] failed', error)
    return NextResponse.json({ error: 'Vi kunde inte spara prisberäkningen just nu.' }, { status: 503 })
  }
}

export function POST(request: Request) {
  return observeApiOperation('checkout_context', () => handlePost(request))
}
