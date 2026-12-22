import { randomUUID } from 'node:crypto'
import { unstable_cache } from 'next/cache.js'
import { after } from 'next/server.js'
import {
  fetchOpsPublicContractDiagnostics,
  fetchOpsPublicContractsSnapshot,
  isOpsError,
  isTransientOpsError,
  OpsError,
  publicContractsCacheKey,
  WEBSITE_OPENAPI_SCHEMA_SHA256,
  type OpsBlockedPublicContract,
  type OpsPublicContract,
  type OpsPublicContractsSnapshot,
} from '@/lib/ops/client'
import { GRIDEX_WEBSITE_API_CONTRACT_VERSION } from '@/lib/ops/contract'
import { applyPublicContractValidity, buildPublicContractPresentation, type PublicContractDisplay } from '@/lib/website/publicContractDisplay'
import type { WebsiteCustomerType } from '@/lib/website/customerType'
import { emitPublicContractMetrics } from '@/lib/website/publicContractObservability'
import { CONTRACT_PARSER_VERSION } from '@/lib/website/publicContractPolicy'
import { maxWebsitePublicContractSnapshotAgeMs, readWebsitePublicContractSnapshot } from '@/lib/website/publicContractSnapshotStore'
import { WEBSITE_PUBLIC_CONTRACTS_CACHE_TAG } from '@/lib/website/publicContractCache'
import { observeApiOperation, recordApiCache } from '@/lib/observability/apiPerformance'

const FAST_PUBLIC_CONTRACT_SNAPSHOT_MAX_AGE_MS = 60_000
const FAST_PUBLIC_CONTRACT_REVALIDATE_AFTER_MS = 10_000
const PUBLIC_CONTRACT_DATA_CACHE_SECONDS = 15
// How long a visitor may wait for OPS before signup is paused as unconfirmed.
const PUBLIC_CONTRACT_CONFIRMATION_TIMEOUT_MS = 2_500
const publicContractConfirmationRetryAt = new Map<string, number>()
const publicContractRevalidations = new Set<string>()
const publicContractRefreshRequests = new Map<string, Promise<OpsPublicContractsSnapshot>>()

export type WebsitePublicContractFeedState =
  | 'feed_loaded_with_contracts'
  | 'feed_loaded_empty'
  | 'feed_loaded_with_blocked_contracts'

export function classifyWebsitePublicContractFeedState(
  visibleCount: number,
  blockedCount: number,
): WebsitePublicContractFeedState {
  if (visibleCount > 0) return 'feed_loaded_with_contracts'
  if (blockedCount > 0) return 'feed_loaded_with_blocked_contracts'
  return 'feed_loaded_empty'
}

export type WebsiteBlockedPublicContract = OpsBlockedPublicContract & {
  source: 'upstream_parse' | 'website_readiness'
}

export type WebsitePublicContractCard = {
  contract: OpsPublicContract
  display: PublicContractDisplay
}

export type WebsitePublicContractFeed = {
  contracts: OpsPublicContract[]
  cards: WebsitePublicContractCard[]
  blockedContracts: WebsiteBlockedPublicContract[]
  state: WebsitePublicContractFeedState
  snapshot: OpsPublicContractsSnapshot
}

function safeOpsError(error: unknown) {
  return {
    status: isOpsError(error) ? error.status : null,
    code: isOpsError(error) ? error.code : null,
    request_id: isOpsError(error) ? error.requestId : null,
    correlation_id: isOpsError(error) ? error.correlationId : null,
    retryable: isTransientOpsError(error),
    details: isOpsError(error) ? error.details : null,
    message: error instanceof Error ? error.message : String(error),
  }
}

function localSupportReference(): string {
  return randomUUID().slice(0, 8).toUpperCase()
}

export function logWebsitePublicContractFeedError(
  context: string,
  error: unknown,
  { includeSupportReference = false }: { includeSupportReference?: boolean } = {},
): string | null {
  const details = safeOpsError(error)
  const reference = includeSupportReference
    ? details.request_id ?? details.correlation_id ?? localSupportReference()
    : null
  console.error(`[${context}] public contracts load failed`, reference === null
    ? details
    : { ...details, support_reference: reference })
  return reference
}

export function logWebsiteBlockedPublicContractFeed(
  context: string,
  snapshot: Pick<OpsPublicContractsSnapshot, 'upstream_request_id' | 'upstream_correlation_id' | 'publication_revision'>,
): string {
  const reference = snapshot.upstream_request_id?.trim()
    || snapshot.upstream_correlation_id?.trim()
    || (snapshot.publication_revision === null ? localSupportReference() : `PUB-${snapshot.publication_revision}`)
  console.warn(`[${context}] no public contracts can be displayed`, {
    support_reference: reference,
    publication_revision: snapshot.publication_revision,
  })
  return reference
}

function readinessReasonCode(reason: string): string {
  const normalized = reason.toLocaleLowerCase('sv-SE')
  if (normalized.includes('offer_reference')) return 'missing_offer_reference'
  if (normalized.includes('namn saknas')) return 'missing_name'
  if (normalized.includes('avtalstyp')) return 'unsupported_contract_type'
  if (normalized.includes('energiriktning')) return 'energy_direction_not_supported'
  if (normalized.includes('produktionsprissättning')) return 'pricing_incomplete'
  if (normalized.includes('juridik') || normalized.includes('dokument')) return 'legal_metadata_incomplete'
  if (normalized.includes('gäller från') || normalized.includes('slutdatum') || normalized.includes('giltighetsperiod')) {
    return 'invalid_validity_window'
  }
  if (normalized.includes('ogiltig') || normalized.includes('pris')) return 'pricing_incomplete'
  return 'invalid_public_contract'
}

async function diagnoseEmptyFeed(context: string, customerType?: WebsiteCustomerType | null): Promise<void> {
  try {
    const diagnostics = await fetchOpsPublicContractDiagnostics(customerType)
    console.warn(`[${context}] public contracts feed is empty`, {
      items: diagnostics.items.map((item) => ({
        offer_reference: item.offer_reference,
        name: item.name,
        visible: item.visible,
        blockers: item.blockers,
      })),
    })
  } catch (error) {
    console.warn(`[${context}] public contracts diagnostics unavailable`, safeOpsError(error))
  }
}

async function readFastPublicContractSnapshot(
  customerType?: WebsiteCustomerType | null,
): Promise<OpsPublicContractsSnapshot | null> {
  try {
    return await readWebsitePublicContractSnapshot(publicContractsCacheKey(customerType), {
      contractVersion: GRIDEX_WEBSITE_API_CONTRACT_VERSION,
      parserVersion: CONTRACT_PARSER_VERSION,
      schemaSha256: WEBSITE_OPENAPI_SCHEMA_SHA256,
      maxAgeMs: FAST_PUBLIC_CONTRACT_SNAPSHOT_MAX_AGE_MS,
    })
  } catch (error) {
    console.warn('[gridex-public-contracts] fast snapshot read unavailable', {
      message: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

const readCachedPublicContractSnapshot = unstable_cache(
  async (
    _cacheIdentity: string,
    customerType: WebsiteCustomerType | null,
  ): Promise<{ snapshot: OpsPublicContractsSnapshot; presentation: PublicContractDisplay[] }> => {
    recordApiCache('public_contract_data', 'fill')
    const snapshot = await readFastPublicContractSnapshot(customerType) ?? await fetchOpsPublicContractsSnapshot(customerType, {
      signal: AbortSignal.timeout(8_000),
    })
    if (snapshot.stale) pauseForegroundConfirmation(publicContractsCacheKey(customerType))
    return { snapshot, presentation: snapshot.contracts.map(buildPublicContractPresentation) }
  },
  ['gridex-public-contract-presentation-v2'],
  {
    revalidate: PUBLIC_CONTRACT_DATA_CACHE_SECONDS,
    tags: [WEBSITE_PUBLIC_CONTRACTS_CACHE_TAG],
  },
)

function pauseForegroundConfirmation(cacheKey: string) {
  publicContractConfirmationRetryAt.set(cacheKey, Date.now() + PUBLIC_CONTRACT_DATA_CACHE_SECONDS * 1000)
}

// after() inherits the ISR render's work-unit. Run the no-store upstream read
// inside Next's supported cache scope so static rendering does not abort it.
// Store only confirmed snapshots. The previous verification timestamp is part
// of the key so an expired Next cache value can be revalidated in the request.
// A request waiting for the answer also passes its time window: Next serves an
// expired entry once more while it revalidates, and an old confirmation must
// never answer for the current catalogue.
const refreshPublicContractSnapshot = unstable_cache(
  async (
    cacheIdentity: string,
    _foregroundWindow: number | null,
    customerType: WebsiteCustomerType | null,
    previousVerification: string,
  ): Promise<OpsPublicContractsSnapshot> => {
    const refreshIdentity = `${cacheIdentity}:${previousVerification}`
    const pending = publicContractRefreshRequests.get(refreshIdentity)
    if (pending) return pending
    const request = fetchOpsPublicContractsSnapshot(customerType, {
      allowStaleFallback: false,
      signal: AbortSignal.timeout(8_000),
    }).then((snapshot) => {
      if (snapshot.stale) {
        throw new OpsError('OPS kunde inte bekräfta avtalskatalogens aktualitet.', 503, {
          code: 'ops_public_contracts_revalidation_unconfirmed', retryable: true,
        })
      }
      assertPublicContractSnapshotAge(Date.now() - Date.parse(snapshot.fetched_at))
      return snapshot
    })
    publicContractRefreshRequests.set(refreshIdentity, request)
    try {
      return await request
    } finally {
      if (publicContractRefreshRequests.get(refreshIdentity) === request) {
        publicContractRefreshRequests.delete(refreshIdentity)
      }
    }
  },
  ['gridex-public-contract-refresh-v2'],
  {
    revalidate: PUBLIC_CONTRACT_DATA_CACHE_SECONDS,
    tags: [WEBSITE_PUBLIC_CONTRACTS_CACHE_TAG],
  },
)

function refreshPublicContractSnapshotNow(
  cacheKey: string,
  customerType: WebsiteCustomerType | null,
  previousVerification: string,
) {
  const window = Math.floor(Date.now() / (PUBLIC_CONTRACT_DATA_CACHE_SECONDS * 1000))
  return refreshPublicContractSnapshot(cacheKey, window, customerType, previousVerification)
}

// The first visitor after a quiet minute receives an old cache entry. That is
// not evidence of an outage, so ask OPS once before signup is paused.
async function confirmPublicContractSnapshot(
  context: string,
  cacheKey: string,
  customerType: WebsiteCustomerType | null,
  previousVerification: string,
): Promise<OpsPublicContractsSnapshot | null> {
  if (Date.now() < (publicContractConfirmationRetryAt.get(cacheKey) ?? 0)) return null
  const request = refreshPublicContractSnapshotNow(cacheKey, customerType, previousVerification).then(
    (snapshot) => {
      publicContractConfirmationRetryAt.delete(cacheKey)
      return snapshot
    },
    (error) => {
      pauseForegroundConfirmation(cacheKey)
      console.warn(`[${context}] public contracts confirmation failed`, safeOpsError(error))
      return null
    },
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), PUBLIC_CONTRACT_CONFIRMATION_TIMEOUT_MS)
  })
  try {
    const result = await Promise.race([request, timeout])
    if (result !== 'timeout') return result
    pauseForegroundConfirmation(cacheKey)
    // Let the slow answer finish so that the next visitor can use it.
    after(() => request)
    return null
  } finally {
    clearTimeout(timer)
  }
}

function schedulePublicContractRevalidation(
  context: string,
  snapshot: OpsPublicContractsSnapshot,
  customerType?: WebsiteCustomerType | null,
): void {
  if (Date.now() - Date.parse(snapshot.fetched_at) < FAST_PUBLIC_CONTRACT_REVALIDATE_AFTER_MS) return

  const cacheKey = publicContractsCacheKey(customerType)
  if (publicContractRevalidations.has(cacheKey)) {
    recordApiCache('public_contract_refresh', 'join')
    return
  }
  publicContractRevalidations.add(cacheKey)
  recordApiCache('public_contract_refresh', 'scheduled')

  after(async () => {
    try {
      await refreshPublicContractSnapshot(cacheKey, null, customerType ?? null, snapshot.fetched_at)
    } catch (error) {
      console.warn(`[${context}] public contracts post-response revalidation failed`, safeOpsError(error))
    } finally {
      publicContractRevalidations.delete(cacheKey)
    }
  })
}

type FeedInput = {
  context: string
  customerType?: WebsiteCustomerType | null
  forceFresh?: boolean
}

function assertPublicContractSnapshotAge(age: number) {
  if (!Number.isFinite(age) || age > maxWebsitePublicContractSnapshotAgeMs()) {
    throw new OpsError('Aktuella elavtal kunde inte verifieras.', 503, {
      code: 'public_contract_snapshot_expired', retryable: true,
    })
  }
}

export async function loadWebsitePublicContractFeed(input: FeedInput): Promise<WebsitePublicContractFeed> {
  return observeApiOperation('contracts_feed', () => readWebsitePublicContractFeed(input))
}

async function readWebsitePublicContractFeed(input: FeedInput): Promise<WebsitePublicContractFeed> {
  const customerType = input.customerType ?? null
  let snapshot: OpsPublicContractsSnapshot
  let presentation: PublicContractDisplay[]

  if (input.forceFresh) {
    recordApiCache('public_contract_data', 'bypass')
    snapshot = await fetchOpsPublicContractsSnapshot(customerType, { forceFresh: true })
    presentation = snapshot.contracts.map(buildPublicContractPresentation)
  } else {
    recordApiCache('public_contract_data', 'lookup')
    const cacheKey = publicContractsCacheKey(customerType)
    const cached = await readCachedPublicContractSnapshot(cacheKey, customerType)
    snapshot = cached.snapshot
    presentation = cached.presentation
    const age = Date.now() - Date.parse(snapshot.fetched_at)
    if (!Number.isFinite(age) || age > maxWebsitePublicContractSnapshotAgeMs()) {
      // The expired result must never authorize checkout or be used as an
      // outage fallback. A verified 304 or a new 200 can answer this request.
      snapshot = await refreshPublicContractSnapshotNow(cacheKey, customerType, snapshot.fetched_at)
      presentation = snapshot.contracts.map(buildPublicContractPresentation)
    } else if (snapshot.stale || age > FAST_PUBLIC_CONTRACT_SNAPSHOT_MAX_AGE_MS) {
      const confirmed = await confirmPublicContractSnapshot(input.context, cacheKey, customerType, snapshot.fetched_at)
      if (confirmed) {
        snapshot = confirmed
        presentation = snapshot.contracts.map(buildPublicContractPresentation)
      }
    } else {
      schedulePublicContractRevalidation(input.context, snapshot, customerType)
    }
  }

  const snapshotAge = Date.now() - Date.parse(snapshot.fetched_at)
  assertPublicContractSnapshotAge(snapshotAge)
  if (!input.forceFresh && !snapshot.stale && snapshotAge > FAST_PUBLIC_CONTRACT_SNAPSHOT_MAX_AGE_MS) {
    snapshot = { ...snapshot, stale: true, stale_reason: 'cached_snapshot_age' }
  }

  const contracts: OpsPublicContract[] = []
  const cards: WebsitePublicContractCard[] = []
  const blockedContracts: WebsiteBlockedPublicContract[] = snapshot.blocked_contracts.map((item) => ({
    ...item,
    source: 'upstream_parse',
  }))

  for (const [index, contract] of snapshot.contracts.entries()) {
    const display = applyPublicContractValidity(contract, presentation[index])
    if (display.ready) {
      contracts.push(contract)
      cards.push({ contract, display })
      continue
    }
    blockedContracts.push({
      offer_reference: contract.offer_reference || null,
      source: 'website_readiness',
      reasons: [...new Set(display.blockedReasons.map(readinessReasonCode))],
    })
  }

  if (snapshot.stale) {
    console.warn(`[${input.context}] serving cached public contracts marked stale`, {
      publication_revision: snapshot.publication_revision,
      fetched_at: snapshot.fetched_at,
      stale_reason: snapshot.stale_reason,
    })
  }

  if (blockedContracts.length > 0) {
    console.warn(`[${input.context}] blocked public contracts`, {
      offers: blockedContracts,
    })
  }

  if (contracts.length === 0 && snapshot.feed_state !== 'canonical_empty') {
    after(() => diagnoseEmptyFeed(input.context, customerType))
  }

  const state = classifyWebsitePublicContractFeedState(contracts.length, blockedContracts.length)

  emitPublicContractMetrics({
    context: input.context,
    upstreamCount: snapshot.contracts.length + snapshot.blocked_contracts.length,
    visibleCount: contracts.length,
    blockedCount: blockedContracts.length,
    warningCount: snapshot.warnings.length,
    compatibilityIssueCount: snapshot.compatibility_issues.length,
    feedEmpty: contracts.length === 0,
    contractVersion: snapshot.contract_version,
    parserVersion: snapshot.parser_version,
    publicationRevision: snapshot.publication_revision,
  })

  console.info(`[${input.context}] public contracts feed classified`, {
    parser_version: snapshot.parser_version,
    schema_sha256: snapshot.schema_sha256,
    contract_version: snapshot.contract_version,
    publication_revision: snapshot.publication_revision,
    feed_state: snapshot.feed_state,
    empty_feed_reason: snapshot.empty_feed_authorization?.reason ?? null,
    upstream_count: snapshot.contracts.length + snapshot.blocked_contracts.length,
    accepted_count: contracts.length,
    blocked_count: blockedContracts.length,
    warning_count: snapshot.warnings.length,
    compatibility_issue_count: snapshot.compatibility_issues.length,
    state,
    upstream_status: snapshot.upstream_status,
    upstream_etag: snapshot.etag,
    upstream_request_id: snapshot.upstream_request_id,
    upstream_correlation_id: snapshot.upstream_correlation_id,
  })

  return { contracts, cards, blockedContracts, state, snapshot }
}
