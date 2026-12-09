import { CHECKOUT_STREET_TOO_LONG, normalizeCheckoutStreet } from '@/lib/website/checkoutAddress'
import { observeApiOperation } from '@/lib/observability/apiPerformance'
import { NextResponse } from 'next/server'
import { fetchOpsWebsiteEnergyArea, getOpsClientStatus, isOpsError } from '@/lib/ops/client'
import { issueWebsiteEnergyAreaToken, energyAreaTokenConfigured } from '@/lib/website/energyAreaToken'
import { persistOpsEnergyAreaResolution } from '@/lib/website/energyAreaStore'
import { checkRateLimit, clientIpFromHeaders } from '@/lib/security/rateLimit'
import { checkoutRateLimitResponse } from '@/lib/website/checkoutRateLimit'
import { readWebJson } from '@/lib/api/webBoundary'
import { parseRequestedStartSelection, PAST_REQUESTED_START_MESSAGE } from '@/lib/website/requestedStart'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type ResolvePayload = {
  postal_code?: unknown
  city?: unknown
  street?: unknown
  street_number?: unknown
  address?: unknown
  country?: unknown
  grid_area_code?: unknown
  facility_id?: unknown
  metering_point_id?: unknown
  requested_start_mode?: unknown
  requested_start_date?: unknown
}

function text(value: unknown, max = 180): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().slice(0, max)
  return normalized || null
}

function resolutionBlockedMessage(nextAction: string | null | undefined): string {
  const action = (nextAction ?? '').trim().toLowerCase()
  if (/facility|metering|anlägg|matpunkt|mätpunkt/.test(action)) {
    return 'Vi behöver fler anläggningsuppgifter innan priset kan hämtas.'
  }
  if (/address|postal|street|city|adress|postnummer|ort/.test(action)) {
    return 'Adressen behöver kompletteras eller kontrolleras innan priset kan hämtas.'
  }
  return 'Elområdet kunde identifieras, men priset är inte tillgängligt just nu.'
}

function publicBlockers(blockers: Array<{ code: string; message?: string | null; field?: string | null; retryable?: boolean | null }>) {
  return blockers.map((blocker) => ({
    code: blocker.code,
    message: blocker.message ?? null,
    field: blocker.field ?? null,
    retryable: blocker.retryable ?? null,
  }))
}

async function handlePost(req: Request) {
  req.signal.throwIfAborted()
  const requestId = globalThis.crypto.randomUUID()
  const rateLimit = await checkRateLimit(
    `website-energy-resolve:${clientIpFromHeaders(new Headers(req.headers))}`,
    { limit: 30, windowMs: 5 * 60_000 },
  )
  req.signal.throwIfAborted()
  if (!rateLimit.allowed) {
    const { code, init } = checkoutRateLimitResponse(rateLimit)
    return NextResponse.json(
      { error: init.status === 503 ? 'Elområdeskontrollen är tillfälligt otillgänglig.' : 'För många adresskontroller. Vänta en stund och försök igen.', code },
      init,
    )
  }
  if (!getOpsClientStatus().configured || !energyAreaTokenConfigured()) {
    return NextResponse.json({ error: 'Elområdeskontrollen är inte konfigurerad just nu.' }, { status: 503 })
  }

  const parsedBody = await readWebJson<ResolvePayload>(req)
  req.signal.throwIfAborted()
  if (!parsedBody.ok) return parsedBody.response
  const body = parsedBody.value
  const postalCode = text(body?.postal_code, 20)?.replace(/\s+/g, '') ?? null
  const city = text(body?.city)
  const address = normalizeCheckoutStreet(body?.address ?? body?.street)
  if (address === null) {
    return NextResponse.json({ error: { code: 'validation_error', field: 'address', message: CHECKOUT_STREET_TOO_LONG } }, { status: 400 })
  }
  const streetNumber = text(body?.street_number, 40)
  const country = text(body?.country, 2)?.toUpperCase() ?? 'SE'
  const gridAreaCode = text(body?.grid_area_code, 80)
  const facilityId = text(body?.facility_id, 120)
  const meteringPointId = text(body?.metering_point_id, 120)
  const requestedStart = parseRequestedStartSelection({
    mode: body?.requested_start_mode,
    requestedDate: body?.requested_start_date,
  })
  if (!requestedStart.ok) {
    return NextResponse.json(
      { error: { code: 'validation_error', field: requestedStart.code === 'requested_start_mode_invalid' ? 'requested_start_mode' : 'requested_start_date', message: requestedStart.code === 'requested_start_date_past' ? PAST_REQUESTED_START_MESSAGE : requestedStart.code } },
      { status: 400 },
    )
  }

  const hasStrongIdentifier = Boolean(gridAreaCode || facilityId || meteringPointId)
  if (!hasStrongIdentifier && (!postalCode || !/^\d{5}$/.test(postalCode) || !city || !address)) {
    return NextResponse.json(
      { error: 'Ange en fullständig adress eller ett giltigt anläggnings-ID.' },
      { status: 400 },
    )
  }

  try {
    const resolution = await fetchOpsWebsiteEnergyArea({
      postal_code: postalCode,
      city,
      address,
      street: address,
      street_number: streetNumber,
      country,
      grid_area_code: gridAreaCode,
      facility_id: facilityId,
      metering_point_id: meteringPointId,
      requested_start_mode: requestedStart.value.mode,
      requested_start_date: requestedStart.value.requestedDate,
    }, req.signal)
    req.signal.throwIfAborted()

    const structurallyResolved = Boolean(
      resolution.price_area_code &&
      resolution.resolution_id &&
      resolution.valid_until &&
      resolution.price_area_assurance.price_area === resolution.price_area_code &&
      resolution.price_area_assurance.unique_price_area_count === 1,
    )
    if (!structurallyResolved || resolution.capabilities.pricing_ready !== true) {
      console.warn('[website energy resolve] pricing is blocked', {
        request_id: requestId,
        resolution_id: resolution.resolution_id ?? null,
        resolution_status: resolution.resolution_status ?? resolution.status,
        pricing_ready: resolution.capabilities.pricing_ready,
        quote_ready: resolution.capabilities.quote_ready,
        pricing_blockers: resolution.blockers.pricing.map((blocker) => blocker.code),
        next_required_action: resolution.next_required_action ?? null,
        retryable: resolution.retryable,
        confidence: resolution.price_area_assurance.confidence,
        price_area_assurance_status: resolution.price_area_assurance.status,
        price_area_assurance_source: resolution.price_area_assurance.source,
      })
      return NextResponse.json(
        {
          error: resolution.customer_message || resolutionBlockedMessage(resolution.next_required_action),
          code: 'resolution_pricing_not_ready',
          next_required_action: resolution.next_required_action ?? null,
          blockers: publicBlockers(resolution.blockers.pricing),
          warnings: resolution.warnings,
          retryable: resolution.retryable,
          request_id: requestId,
        },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const location = {
      postalCode: postalCode ?? '',
      city: city ?? '',
      address: address ?? meteringPointId ?? facilityId ?? gridAreaCode ?? '',
    }
    const issued = issueWebsiteEnergyAreaToken({ resolution, location })
    if (!issued) throw new Error('OPS energy-area resolution could not be signed.')
    await persistOpsEnergyAreaResolution({ resolution, location })

    return NextResponse.json(
      {
        data: {
          status: resolution.status,
          resolution_id: resolution.resolution_id,
          resolution_token: issued.token,
          valid_until: resolution.valid_until,
          price_area_code: resolution.price_area_code,
          grid_area_code: resolution.grid_area_code ?? null,
          grid_owner_name: resolution.grid_owner_name ?? null,
          confidence: resolution.price_area_assurance.confidence,
          resolution_status: resolution.resolution_status ?? resolution.status,
          price_area_assurance: issued.payload.price_area_assurance,
          capabilities: resolution.capabilities,
          blockers: {
            pricing: publicBlockers(resolution.blockers.pricing),
            quote: publicBlockers(resolution.blockers.quote),
            facility_lookup: publicBlockers(resolution.blockers.facility_lookup),
            switch_creation: publicBlockers(resolution.blockers.switch_creation),
            switch_dispatch: publicBlockers(resolution.blockers.switch_dispatch),
          },
          retryable: resolution.retryable,
          warnings: resolution.warnings,
          source: resolution.source
            ? {
                provider: resolution.source.provider ?? null,
                reference: resolution.source.reference ?? null,
                resolved_by: resolution.source.resolved_by ?? null,
                as_of: resolution.source.as_of ?? null,
              }
            : null,
          contract_version: resolution.contract_version,
          customer_message: resolution.customer_message ?? null,
          assurance_level: resolution.price_area_assurance.status,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (error) {
    req.signal.throwIfAborted()
    console.error('[website energy resolve] OPS resolver failed', {
      request_id: requestId,
      upstream_request_id: isOpsError(error) ? error.requestId : null,
      correlation_id: isOpsError(error) ? error.correlationId : null,
      endpoint: isOpsError(error) ? error.endpoint : null,
      status: isOpsError(error) ? error.status : null,
      code: isOpsError(error) ? error.code : null,
      retryable: isOpsError(error) ? error.retryable : null,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      {
        error: `Vi kunde inte kontrollera elområdet just nu. Referens: ${requestId.slice(0, 8)}.`,
        code: isOpsError(error) ? error.code : 'energy_resolution_failed',
        request_id: requestId,
        retryable: isOpsError(error) ? error.retryable : true,
      },
      { status: isOpsError(error) ? error.status : 503 },
    )
  }
}

export async function POST(request: Request) {
  return observeApiOperation('energy_area', async () => {
    try {
      return await handlePost(request)
    } catch (error) {
      if (request.signal.aborted) return new Response(null, { status: 499 })
      throw error
    }
  })
}
