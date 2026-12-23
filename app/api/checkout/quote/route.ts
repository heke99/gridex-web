import { CHECKOUT_STREET_TOO_LONG, normalizeCheckoutStreet } from '@/lib/website/checkoutAddress'
import { observeApiOperation, observeCheckoutStep } from '@/lib/observability/apiPerformance'
import { NextResponse } from 'next/server'
import { opsRetryAfterHeaders } from '@/lib/ops/errors'
import { publicContractOpaqueEtag } from '@/lib/ops/httpSafety'
import {
  fetchOpsPublicContractsSnapshot,
  fetchOpsWebsiteQuoteAutoSelect,
  getOpsClientStatus,
  hasRecentlySeenPublicOffer,
  isOpsError,
  type OpsWebsitePriceArea,
} from '@/lib/ops/client'
import {
  issueWebsitePricingQuote,
  quoteToWebsitePricingPreview,
  websitePricingQuoteConfigured,
} from '@/lib/website/pricingQuote'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'
import { buildPublicContractDisplay } from '@/lib/website/publicContractDisplay'
import { PRICE_OPTION_TERMS_UNAVAILABLE, verifiedPriceOptionTerms } from '@/lib/website/priceOptionTerms'
import { contractSupportsCustomerType, parseWebsiteCustomerType } from '@/lib/website/customerType'
import { parseRequestedStartSelection, PAST_REQUESTED_START_MESSAGE } from '@/lib/website/requestedStart'
import { CUSTOMER_NETWORK_FEE_NOTICE } from '@/lib/website/customerFacingCopy'
import { persistWebsitePricingSnapshot } from '@/lib/website/pricingSnapshotStore'
import { verifyWebsiteEnergyAreaToken } from '@/lib/website/energyAreaToken'
import {
  isStrictCalendarDate,
  stockholmCalendarDate,
} from '@/lib/website/businessDate'
import { readWebJson } from '@/lib/api/webBoundary'
import { selectAutomaticPublicContractPriceOption } from '@/lib/website/publicContractContract'
import { prepareWebsiteCheckoutHandoff, readWebsiteCheckoutHandoff, type WebsiteCheckoutIntent } from '@/lib/website/checkoutContextStore'
import { checkoutHandoffContext } from '@/lib/website/checkoutHandoffContext'
import { consumptionProfileMatchesMonthlyKwh, normalizeWebsiteConsumptionProfile } from '@/lib/website/consumptionEstimator'
import type { WebsitePricingPreview } from '@/lib/website/publicApi'
import {
  GRIDEX_FALLBACK_INVOICE_DELIVERY_METHOD,
  GRIDEX_WEBSITE_SITE_COUNT,
  gridexWebsiteSelectedComponentReferences,
  matchesGridexWebsiteCheckoutPolicy,
} from '@/lib/website/checkoutPolicy'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AREAS = new Set<OpsWebsitePriceArea>(['SE1', 'SE2', 'SE3', 'SE4'])

type PreviewPayload = {
  offer_reference?: unknown
  price_area_code?: unknown
  resolution_token?: unknown
  postal_code?: unknown
  city?: unknown
  address?: unknown
  estimated_monthly_kwh?: unknown
  annual_consumption_kwh?: unknown
  requested_start_mode?: unknown
  requested_start_date?: unknown
  quote_attempt_id?: unknown
  customer_type?: unknown
  price_option_reference?: unknown
  invoice_delivery_method?: unknown
  selected_component_references?: unknown
  site_count?: unknown
  checkout_consumption_profile?: unknown
  resume_checkout_attempt?: unknown
}

function text(value: unknown, max = 180): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().slice(0, max)
  return normalized || null
}

function requiredConsumption(value: unknown, max = 2_400_000): number | null {
  const parsed = Number(typeof value === 'string' ? value.replace(',', '.') : value)
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= max ? parsed : null
}

function requestedPriceArea(value: unknown): OpsWebsitePriceArea | null {
  const area = typeof value === 'string' ? value.toUpperCase() : ''
  return AREAS.has(area as OpsWebsitePriceArea) ? area as OpsWebsitePriceArea : null
}

function quoteReply(preview: WebsitePricingPreview, checkoutToken?: string, upstreamRequestId: string | null = null) {
  const data = {
    ...preview,
    customerNotice: CUSTOMER_NETWORK_FEE_NOTICE,
    quote_source: 'website' as const,
    token_issuer: 'website' as const,
    canonical_source: 'ops' as const,
  }
  return NextResponse.json({ data, upstream_request_id: upstreamRequestId, ...(checkoutToken ? { checkout_token: checkoutToken } : {}) },
    { headers: { 'Cache-Control': 'private, no-store' } })
}

async function handlePost(req: Request) {
  const requestId = globalThis.crypto.randomUUID()
  const rateLimit = await checkRateLimit(
    `website-pricing-preview:${clientIpFromHeaders(new Headers(req.headers))}`,
    { limit: 30, windowMs: 5 * 60_000 },
  )
  if (!rateLimit.allowed) {
    const { code, init } = checkoutRateLimitResponse(rateLimit)
    return NextResponse.json(
      { error: init.status === 503 ? 'Prisverifieringen är tillfälligt otillgänglig.' : 'För många prisförfrågningar. Vänta en stund och försök igen.', code },
      init,
    )
  }
  if (!getOpsClientStatus().configured || !websitePricingQuoteConfigured()) {
    return NextResponse.json({ error: 'Prisverifieringen är inte konfigurerad just nu.' }, { status: 503 })
  }

  const parsedBody = await readWebJson<PreviewPayload>(req)
  if (!parsedBody.ok) return parsedBody.response
  const body = parsedBody.value
  const monthlyKwh = requiredConsumption(body?.estimated_monthly_kwh, 200_000)
  const annualKwh = requiredConsumption(body?.annual_consumption_kwh)
  const postalCode = text(body?.postal_code, 20)?.replace(/\s+/g, '') ?? null
  const city = text(body?.city)
  const address = normalizeCheckoutStreet(body?.address)
  if (address === null) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'address', message: CHECKOUT_STREET_TOO_LONG } }, { status: 400 })
  }
  const offerReference = text(body?.offer_reference)
  const requestedStart = parseRequestedStartSelection({
    mode: body?.requested_start_mode,
    requestedDate: body?.requested_start_date,
  })
  const quoteAttemptId = text(body?.quote_attempt_id, 80)
  const canonicalStartDate = requestedStart.ok && requestedStart.value.mode === 'specific_date'
    ? requestedStart.value.requestedDate
    : stockholmCalendarDate()
  const customerType = parseWebsiteCustomerType(body?.customer_type)
  const areaToken = text(body?.resolution_token, 12_000)
  const consumptionProfile = normalizeWebsiteConsumptionProfile(body?.checkout_consumption_profile)
  const claimedArea = requestedPriceArea(body?.price_area_code)
  // Commercial defaults are server-owned. Values supplied by the browser are
  // intentionally ignored so the customer cannot override OPS/Gridex policy.
  const requestedInvoiceMethod = GRIDEX_FALLBACK_INVOICE_DELIVERY_METHOD
  const requestedComponents = gridexWebsiteSelectedComponentReferences()
  const requestedSiteCount = GRIDEX_WEBSITE_SITE_COUNT

  if (!customerType) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'customer_type', message: 'customer_type måste vara private eller business.' } }, { status: 400 })
  }
  if (!requestedStart.ok) {
    return NextResponse.json({ error: { code: 'validation_error', field: requestedStart.code.startsWith('requested_start_mode') ? 'requested_start_mode' : 'requested_start_date', message: requestedStart.code === 'requested_start_date_past' ? PAST_REQUESTED_START_MESSAGE : requestedStart.code } }, { status: 400 })
  }
  if (!quoteAttemptId || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quoteAttemptId)) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'quote_attempt_id', message: 'quote_attempt_id måste vara ett giltigt UUID.' } }, { status: 400 })
  }
  if (!monthlyKwh || !annualKwh || !postalCode || !/^\d{5}$/.test(postalCode) || !city || !address || !offerReference || !areaToken || !isStrictCalendarDate(canonicalStartDate)) {
    return NextResponse.json({ error: 'Adress, avtal, förbrukning och verifierat elområde krävs.' }, { status: 400 })
  }
  if (body.checkout_consumption_profile !== undefined && (!consumptionProfile ||
    !consumptionProfileMatchesMonthlyKwh(consumptionProfile, monthlyKwh) || Math.abs(consumptionProfile.annual_kwh - annualKwh) > 0.001)) {
    return NextResponse.json({ error: 'Förbrukningsunderlaget för teckning behöver kontrolleras.', code: 'checkout_consumption_mismatch' }, { status: 400 })
  }
  const intent: WebsiteCheckoutIntent | null = consumptionProfile ? {
    customerType, selectedOffer: offerReference, quoteAttemptId, consumptionProfile,
    location: { postalCode, city, address }, resolutionToken: areaToken,
    requestedStartMode: requestedStart.value.mode, requestedStartDate: requestedStart.value.requestedDate ?? null,
  } : null

  const verifiedArea = verifyWebsiteEnergyAreaToken({
    token: areaToken,
    location: { postalCode, city, address },
  })
  if (!verifiedArea.ok || (claimedArea && claimedArea !== verifiedArea.payload.price_area_code)) {
    return NextResponse.json({ error: 'Adressen och elområdet måste kontrolleras igen.', code: 'energy_area_token_invalid' }, { status: 409 })
  }

  try {
    if (verifiedArea.payload.quote_ready !== true) {
      return NextResponse.json(
        {
          error: 'Elområdet är identifierat, men prisunderlaget kan inte skapas just nu.',
          code: 'resolution_quote_not_ready',
          request_id: requestId,
        },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    if (intent && body.resume_checkout_attempt === true) {
      const cached = await observeCheckoutStep('handoff_lookup', () =>
        readWebsiteCheckoutHandoff(intent, AbortSignal.any([req.signal, AbortSignal.timeout(2_500)]))).catch(() => null)
      req.signal.throwIfAborted()
      if (cached) return quoteReply(cached.context.pricingPreview, cached.token)
    }

    req.signal.throwIfAborted()
    const catalogue = fetchOpsPublicContractsSnapshot(customerType, { allowStaleFallback: false, signal: req.signal })
    const quoteController = new AbortController()
    const quoteSignal = AbortSignal.any([req.signal, quoteController.signal])
    const requestQuote = () => fetchOpsWebsiteQuoteAutoSelect({
      resolution_id: verifiedArea.payload.resolution_id,
      offer_reference: offerReference,
      annual_consumption_kwh: annualKwh,
      start_date: canonicalStartDate,
      quote_attempt_id: quoteAttemptId,
      requested_start_mode: requestedStart.value.mode,
      customer_type: customerType,
      invoice_delivery_method: requestedInvoiceMethod,
      selected_component_references: requestedComponents,
      site_count: requestedSiteCount,
    }, quoteSignal)

    // Only a recent, known offer can start speculatively. The current
    // catalogue still controls whether the quote can be used.
    const earlyQuote = hasRecentlySeenPublicOffer(customerType, offerReference) ? requestQuote() : null
    void earlyQuote?.catch(() => {})
    const contractsSnapshot = await catalogue.catch(error => {
      quoteController.abort()
      throw error
    })
    const contract = contractsSnapshot.contracts.find((item) => item.offer_reference === offerReference)
    if (contractsSnapshot.stale || !contract) {
      quoteController.abort()
      return NextResponse.json({ error: 'Valt elavtal kunde inte verifieras.' }, { status: 404 })
    }
    const presentation = buildPublicContractDisplay(contract)
    if (!presentation.onlineReady) {
      quoteController.abort()
      if (presentation.onlineBlockedReasons?.includes(PRICE_OPTION_TERMS_UNAVAILABLE)) {
        return NextResponse.json({ error: PRICE_OPTION_TERMS_UNAVAILABLE, code: 'price_option_terms_unverified' }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
      }
      return NextResponse.json({ error: 'Valt elavtal kunde inte verifieras.' }, { status: 404 })
    }
    const opsQuote = await (earlyQuote ?? requestQuote())
    const catalogueEtag = publicContractOpaqueEtag(contractsSnapshot.etag ?? null)
    const quoteEtag = publicContractOpaqueEtag(opsQuote.public_contract_etag ?? null)
    if ((opsQuote.publication_revision != null && opsQuote.publication_revision !== contractsSnapshot.publication_revision) ||
      (opsQuote.public_contract_etag && (!quoteEtag || quoteEtag !== catalogueEtag))) {
      return NextResponse.json({
        error: 'Elavtalet uppdaterades medan priset räknades ut. Räkna om priset och granska det nya underlaget.',
        code: 'ops_quote_publication_changed',
      }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
    }
    const priceStartDate = requestedStart.value.mode === 'earliest_possible' ? opsQuote.start_date : canonicalStartDate
    if (requestedStart.value.mode === 'earliest_possible' &&
      (!isStrictCalendarDate(priceStartDate) || priceStartDate < canonicalStartDate)) {
      return NextResponse.json({ error: 'OPS returnerade ett ogiltigt startdatum.', code: 'ops_quote_start_date_invalid' }, { status: 502 })
    }
    const priceOptionSelection = selectAutomaticPublicContractPriceOption({
      options: contract.price_options ?? [],
      customer_type: customerType,
      price_area_code: verifiedArea.payload.price_area_code,
      start_date: priceStartDate,
    })
    if (priceOptionSelection.status !== 'selected') {
      return NextResponse.json(
        {
          error: priceOptionSelection.status === 'selection_required'
            ? 'OPS måste ange exakt ett standardprisalternativ för kundtyp, elområde och startdatum.'
            : 'Inget giltigt prisalternativ finns för kundtyp, elområde och startdatum.',
          code: priceOptionSelection.status === 'selection_required'
            ? 'price_option_default_missing'
            : 'price_option_invalid',
        },
        { status: 409 },
      )
    }
    const selectedPriceOptionReference = priceOptionSelection.option.price_option_reference
    const priceOptionTerms = verifiedPriceOptionTerms(contract, priceOptionSelection.option)
    if (!priceOptionTerms) {
      return NextResponse.json({ error: PRICE_OPTION_TERMS_UNAVAILABLE, code: 'price_option_terms_unverified' }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
    }
    const selectedAreaPriceReference = priceOptionSelection.area_price?.area_price_reference ?? null
    const selectableReferences = new Set(
      (contract.pricing_components ?? []).flatMap((component) =>
        component.component_reference &&
        (component.selection_policy === 'customer_optional' ||
          component.selection_policy === 'conditional')
          ? [component.component_reference]
          : [],
      ),
    )
    if (requestedComponents.some((reference) => !selectableReferences.has(reference))) {
      return NextResponse.json(
        { error: 'Vald pristilläggskomponent kunde inte verifieras.', code: 'component_selection_invalid' },
        { status: 409 },
      )
    }

    if (
      opsQuote.contract.offer_reference !== offerReference ||
      opsQuote.energy_direction !== contract.energy_direction ||
      opsQuote.resolution_id !== verifiedArea.payload.resolution_id ||
      opsQuote.priceArea !== verifiedArea.payload.price_area_code ||
      opsQuote.price_option_reference !== selectedPriceOptionReference ||
      opsQuote.area_price_reference !== selectedAreaPriceReference ||
      Math.abs((opsQuote.annual_consumption_kwh ?? 0) - annualKwh) > 0.001
    ) {
      return NextResponse.json(
        { error: 'OPS-priset matchar inte den verifierade adressen eller förbrukningen.', code: 'ops_quote_context_mismatch' },
        { status: 409 },
      )
    }

    if (requestedStart.value.mode === 'specific_date' && opsQuote.start_date !== canonicalStartDate) {
      const proposed = parseRequestedStartSelection({ mode: 'specific_date', requestedDate: opsQuote.start_date })
      const message = proposed.ok
        ? `Det valda startdatumet kunde inte bekräftas. Gridex föreslår ${opsQuote.start_date}. Välj ett nytt startdatum och räkna om priset.`
        : 'Det valda startdatumet kunde inte bekräftas. Välj ett nytt startdatum och räkna om priset.'
      return NextResponse.json({ error: message, code: 'ops_quote_start_date_changed' }, { status: 409 })
    }

    req.signal.throwIfAborted()
    // Request metadata belongs to this response only, outside the stored and signed preview.
    const { upstream_request_id: upstreamRequestId, ...pricing } = opsQuote
    const preview = { ...pricing, price_option_terms: priceOptionTerms }
    const pricingSnapshotReference = await persistWebsitePricingSnapshot({
      preview,
      contract,
      customerType,
    })
    const lockedPreview = { ...preview, pricing_snapshot_reference: pricingSnapshotReference }
    const websiteQuote = issueWebsitePricingQuote({
      preview: lockedPreview,
      contract,
      customerType,
      requestedStartMode: requestedStart.value.mode,
      quoteAttemptId,
      location: { postalCode, city, address },
    })
    if (!websiteQuote) throw new Error('OPS quote could not be locked for checkout.')

    if (intent && contractSupportsCustomerType(contract.customer_types, customerType) && matchesGridexWebsiteCheckoutPolicy(websiteQuote.quote) &&
      consumptionProfileMatchesMonthlyKwh(intent.consumptionProfile, websiteQuote.quote.estimated_monthly_kwh)) {
      const context = checkoutHandoffContext(intent, websiteQuote.quote, websiteQuote.token, {
        gridAreaCode: verifiedArea.payload.grid_area_code, gridOwnerName: verifiedArea.payload.grid_owner_name,
      })
      const prepared = await observeCheckoutStep('handoff_storage', () => prepareWebsiteCheckoutHandoff(intent, context, {
        status: 'issued', pricingSnapshotReference, quoteReference: websiteQuote.quote.ops_quote_reference, issuedAt: websiteQuote.quote.issued_at,
      }, AbortSignal.any([req.signal, AbortSignal.timeout(2_500)]))).catch(() => null)
      req.signal.throwIfAborted()
      if (prepared) {
        const returned = prepared.context.pricingPreview
        return quoteReply(returned, prepared.token,
          returned.ops_quote_reference === opsQuote.ops_quote_reference ? upstreamRequestId : null)
      }
    }
    return quoteReply(quoteToWebsitePricingPreview(websiteQuote.quote, websiteQuote.token), undefined, upstreamRequestId)
  } catch (error) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    const opsCode = isOpsError(error) ? error.code : null
    const opsDetails = isOpsError(error) && error.details && typeof error.details === 'object' && !Array.isArray(error.details)
      ? error.details as Record<string, unknown>
      : null
    const schemaIssues = Array.isArray(opsDetails?.errors)
      ? opsDetails.errors.flatMap((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return []
          const issue = item as Record<string, unknown>
          const params = issue.params && typeof issue.params === 'object' && !Array.isArray(issue.params)
            ? issue.params as Record<string, unknown>
            : null
          return [{
            path: typeof issue.instancePath === 'string' && issue.instancePath ? issue.instancePath : '/',
            keyword: typeof issue.keyword === 'string' ? issue.keyword : 'unknown',
            message: typeof issue.message === 'string' ? issue.message : null,
            additional_property: typeof params?.additionalProperty === 'string'
              ? params.additionalProperty
              : null,
          }]
        })
      : []
    console.error('[website pricing quote] failed', {
      request_id: requestId,
      upstream_request_id: isOpsError(error) ? error.requestId : null,
      correlation_id: isOpsError(error) ? error.correlationId : null,
      endpoint: isOpsError(error) ? error.endpoint : null,
      status: isOpsError(error) ? error.status : null,
      code: opsCode,
      retryable: isOpsError(error) ? error.retryable : null,
      message: error instanceof Error ? error.message : String(error),
      schema_issues: schemaIssues,
      upstream_contract_schema_version: typeof opsDetails?.contract_schema_version === 'string'
        ? opsDetails.contract_schema_version
        : null,
      upstream_top_level_keys: Array.isArray(opsDetails?.response_top_level_keys)
        ? opsDetails.response_top_level_keys
        : [],
      upstream_data_keys: Array.isArray(opsDetails?.response_data_keys)
        ? opsDetails.response_data_keys
        : [],
    })
    if (isOpsError(error) && error.status === 409 && opsCode === 'idempotency_previous_attempt_failed') {
      return NextResponse.json({
        error: 'Det förra prisförsöket misslyckades. Räkna priset igen för att starta ett nytt försök.',
        code: opsCode, request_id: requestId,
      }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
    }
    const publicCode = isOpsError(error) && error.status === 429
      ? 'rate_limited'
      : opsCode === 'resolution_pricing_not_ready' || opsCode === 'resolution_not_ready'
      ? 'resolution_pricing_not_ready'
      : opsCode === 'resolution_quote_not_ready'
        ? 'resolution_quote_not_ready'
        : opsCode === 'resolution_expired'
          ? 'resolution_expired'
          : opsCode === 'resolution_not_found'
            ? 'resolution_not_found'
            : isOpsError(error)
              ? 'ops_quote_failed'
              : 'website_quote_failed'
    const publicMessage = publicCode === 'rate_limited'
      ? 'För många prisförfrågningar. Vänta en stund och försök igen.'
      : publicCode === 'resolution_pricing_not_ready'
      ? 'Adressen behöver kompletteras eller kontrolleras innan priset kan hämtas.'
      : publicCode === 'resolution_quote_not_ready'
        ? 'Elområdet är identifierat, men prisunderlaget kan inte skapas just nu.'
        : publicCode === 'resolution_expired'
          ? 'Adresskontrollen har löpt ut. Kontrollera adressen igen.'
          : publicCode === 'resolution_not_found'
            ? 'Adresskontrollen kunde inte verifieras. Kontrollera adressen igen.'
            : `Elområdet hittades, men priset kunde inte hämtas för valt avtal. Referens: ${requestId.slice(0, 8)}.`
    return NextResponse.json(
      { error: publicMessage, code: publicCode, request_id: requestId },
      {
        status: isOpsError(error) ? error.status : 503,
        headers: { 'Cache-Control': 'private, no-store', ...opsRetryAfterHeaders(error) },
      },
    )
  }
}

export async function POST(request: Request) {
  return observeApiOperation('quote', () => handlePost(request))
}
