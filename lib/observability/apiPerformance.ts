import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

export const API_PERFORMANCE_SCHEMA = 'gridex.api-performance.v1'
export const API_PERFORMANCE_PREFIX = '[gridex-api-performance] '

export const apiPerformanceSurfaces = ['contracts_feed', 'contracts_endpoint', 'energy_area', 'quote', 'quote_validation', 'checkout_context', 'market_price',
  'mobile_contracts', 'mobile_sites', 'mobile_consumption', 'mobile_invoices', 'mobile_support', 'mobile_inbox', 'mobile_documents', 'mobile_profile'] as const
type Surface = typeof apiPerformanceSurfaces[number]
export const checkoutPerformanceSteps = ['handoff_lookup', 'checkout_catalogue', 'checkout_quote_validation', 'handoff_storage'] as const
type CheckoutStep = typeof checkoutPerformanceSteps[number]
type CacheLayer = 'integration_context' | 'public_contract_data' | 'public_contract_snapshot' | 'public_contract_refresh'
type CacheResult = 'hit' | 'miss' | 'join' | 'bypass' | 'lookup' | 'fill' | 'scheduled' | 'error'
const cacheLayers = new Set<CacheLayer>(['integration_context', 'public_contract_data', 'public_contract_snapshot', 'public_contract_refresh'])
const cacheResults = new Set<CacheResult>(['hit', 'miss', 'join', 'bypass', 'lookup', 'fill', 'scheduled', 'error'])
const publicRoutes = new Set([
  '/integration/context', '/contracts', '/public-contracts', '/public-contracts/diagnostics',
  '/website/public-contracts', '/website/public-contracts/diagnostics',
  '/website/energy-area/resolve', '/website/quote', '/website/quote/validate',
  '/website/market-price/current', '/website/portfolio-prices', '/website/legal-bundle',
  '/website/customer-applications', '/website/customer-events', '/website/switch-status',
])
const customerRoutes = new Set([
  '/customer/portal-bundle', '/customer/contracts', '/customer/sites', '/customer/invoices', '/customer/documents',
  '/customer/legal-acceptances', '/customer/powers-of-attorney', '/customer/me', '/customer/profile-update',
  '/customer/notifications', '/customer/notifications/read', '/customer/support/cases',
  '/customer/consumption/sites', '/customer/consumption/metering-values',
])

/** Bounded route labels only: never include a URL, query, customer ID or document reference. */
export function apiPerformanceRoute(path: string): string {
  const route = path.split('?', 1)[0].replace(/^\/api\/v1(?=\/|$)/, '').replace(/\/+$/, '')
  if (publicRoutes.has(route)) return route
  if (customerRoutes.has(route)) return route
  if (/^\/customer\/invoices\/[^/]+$/.test(route)) return '/customer/invoices/:reference'
  if (/^\/customer\/support\/cases\/[^/]+(?:\/|$)/.test(route)) return '/customer/support/cases/:reference'
  if (/^\/website\/customer-applications\//.test(route)) return '/website/customer-applications/:reference'
  if (/^\/(customer|customer-portal)(\/|$)/.test(route)) return '/customer/*'
  if (/^\/staff(\/|$)/.test(route)) return '/staff/*'
  if (/^\/openapi\//.test(route)) return '/openapi/*'
  return '/other'
}

type UpstreamObservation = {
  route: string
  method: string
  duration_ms: number
  attempts: number
  rate_limited_responses: number
  status: number | null
  outcome: 'success' | 'error'
}
type CacheObservation = { layer: CacheLayer; result: CacheResult; count: number }
type Measurement = {
  upstream: UpstreamObservation[]
  cache: Map<string, CacheObservation>
  steps: Array<{ step: CheckoutStep; duration_ms: number; outcome: 'success' | 'error' }>
  truncated: number
  closed: boolean
}
const measurements = new AsyncLocalStorage<Measurement>()
const milliseconds = (value: number) => Math.round(Math.max(0, Math.min(86_400_000, Number.isFinite(value) ? value : 0)) * 10) / 10
const counter = (value: number) => Math.min(1_000_000, Math.max(0, Math.trunc(Number.isFinite(value) ? value : 0)))

function emit(event: Record<string, unknown>) {
  // Observability must never change the business result or cause a retry.
  try { console.info(API_PERFORMANCE_PREFIX + JSON.stringify({ schema: API_PERFORMANCE_SCHEMA, ...event })) } catch {}
}

export function recordApiCache(layer: CacheLayer, result: CacheResult): void {
  if (!cacheLayers.has(layer) || !cacheResults.has(result)) return
  const current = measurements.getStore()
  if (!current || current.closed) {
    emit({ kind: 'cache', cache: [{ layer, result, count: 1 }] })
    return
  }
  const key = `${layer}:${result}`
  const existing = current.cache.get(key)
  if (existing) existing.count = counter(existing.count + 1)
  else current.cache.set(key, { layer, result, count: 1 })
}

export async function observeCheckoutStep<T>(step: CheckoutStep, operation: () => Promise<T>): Promise<T> {
  const current = measurements.getStore()
  if (!checkoutPerformanceSteps.includes(step) || !current || current.closed || current.steps.length >= 8) return operation()
  const start = performance.now()
  let outcome: 'success' | 'error' = 'error'
  try {
    const result = await operation()
    outcome = 'success'
    return result
  } finally {
    current.steps.push({ step, duration_ms: milliseconds(performance.now() - start), outcome })
  }
}

export function recordOpsPerformance(input: {
  path: string
  method: string
  durationMs: number
  attempts: number
  rateLimitedResponses: number
  status: number | null
  success: boolean
}): void {
  const observation: UpstreamObservation = {
    route: apiPerformanceRoute(input.path),
    method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(input.method) ? input.method : 'OTHER',
    duration_ms: milliseconds(input.durationMs),
    attempts: counter(input.attempts),
    rate_limited_responses: counter(input.rateLimitedResponses),
    status: input.status !== null && Number.isInteger(input.status) && input.status >= 100 && input.status <= 599 ? input.status : null,
    outcome: input.success ? 'success' : 'error',
  }
  const current = measurements.getStore()
  if (!current || current.closed) {
    emit({ kind: 'upstream', upstream: [observation] })
    return
  }
  if (current.upstream.length < 32) current.upstream.push(observation)
  else current.truncated = counter(current.truncated + 1)
}

/** One compact server-log record per measured operation; no exporter, database write or timer. */
export async function observeApiOperation<T>(surface: Surface, operation: () => Promise<T>, mobileVersion?: string): Promise<T> {
  const parent = measurements.getStore()
  if (parent && !parent.closed) return operation()
  const current: Measurement = { upstream: [], cache: new Map(), steps: [], truncated: 0, closed: false }
  const started = performance.now()
  const mobileSurface = surface.startsWith('mobile_')
  const apiRevision = mobileSurface ? process.env.VERCEL_GIT_COMMIT_SHA : undefined
  const mobile = mobileSurface ? {
    request_id: randomUUID(),
    ...(mobileVersion && /^\d{1,10}\.\d{1,10}\.\d{1,10}$/.test(mobileVersion) ? { app_version: mobileVersion } : {}),
    ...(apiRevision && /^[a-f0-9]{40}$/.test(apiRevision) ? { server_revision: apiRevision } : {}),
  } : {}
  let success = false
  let status: number | null = null
  return measurements.run(current, async () => {
    try {
      const value = await operation()
      status = value instanceof Response ? value.status : null
      success = status === null || status < 400
      return value
    } finally {
      current.closed = true
      emit({
        kind: 'operation', surface: apiPerformanceSurfaces.includes(surface) ? surface : 'other',
        duration_ms: milliseconds(performance.now() - started), status,
        ...mobile,
        outcome: success ? 'success' : 'error', upstream: current.upstream,
        cache: [...current.cache.values()], upstream_truncated: current.truncated,
        ...(current.steps.length ? { steps: current.steps } : {}),
      })
    }
  })
}
