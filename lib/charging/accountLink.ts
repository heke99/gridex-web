import type { ChargingAppTarget } from '@/packages/mobile-foundation/src/customerAppLink'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { approvedDocumentUrl, record } from '@/lib/mobile/customerDetails'
import { parseChargingInvoiceDetails, parseChargingInvoices, type ChargingInvoices } from '@/packages/mobile-foundation/src/chargingInvoices'
import {
  isChargingCursor, isChargingFleetMonth, isChargingMonth, isChargingOverviewId, parseChargingOverview, chargingDetailResource,
  parseChargingDetail, parseChargingOrders, parseChargingVehicles, parseChargingFleetCosts, parseChargingFleetVehicleCosts,
  parseChargingFleetUnassignedCosts,
  parseChargingHomeSettlements, type ChargingOverview, type ChargingOrders, type ChargingVehicles,
  type ChargingFleetCosts, type ChargingFleetVehicleCosts, type ChargingHomeSettlements,
  type ChargingFleetUnassignedCosts,
} from '@/packages/mobile-foundation/src/chargingOverview'

export const chargingPrivateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
export const chargingOverviewPath = '/v1/gridex/charging/overview'
export { chargingHomeInvoiceHref, chargingInvoiceStatusLabels, isChargingInvoiceCursor } from '@/packages/mobile-foundation/src/chargingInvoices'
const chargingOrdersPath = '/v1/gridex/charging/orders'
const chargingVehiclesPath = '/v1/gridex/charging/vehicles'
const chargingFleetCostsPath = '/v1/gridex/charging/roaming-cost-periods'
const chargingHomeSettlementsPath = '/v1/gridex/charging/home-settlements'
const chargingInvoicesPath = '/v1/gridex/charging/invoices'
export const chargingLinkCookie = '__Secure-gridex-charging-attempt'

const isChargingId = isChargingOverviewId
export const isLinkCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)

type Operation = 'link.begin' | 'link.finish' | 'link.revoke' | 'charging.read' | 'energy.plan'

export class ChargingServiceError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

export function chargingLinkEnabled() {
  return process.env.GRIDEX_CHARGING_LINK_ENABLED === 'true'
}

export function chargingHttpsOrigin(value?: string) {
  const url = new URL(value ?? '')
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') throw new Error('Invalid charging origin')
  return url.origin
}

function settings() {
  const value = process.env.GRIDEX_CHARGING_SERVICE_KEY ?? ''
  const kid = process.env.GRIDEX_CHARGING_SERVICE_KEY_ID ?? ''
  const key = Buffer.from(value,'base64url')
  if (key.length !== 32 || key.toString('base64url') !== value || !/^[A-Za-z0-9_-]{1,32}$/.test(kid)) {
    throw new Error('Invalid charging key configuration')
  }
  return {
    key, kid,
    issuer: chargingHttpsOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL) + '/auth/v1',
    api: chargingHttpsOrigin(process.env.GRIDEX_CHARGING_API_ORIGIN),
  }
}

export function bindChargingLinkSession(subject: string, claims: Record<string, unknown> | undefined) {
  const {issuer,key} = settings()
  if (claims?.iss !== issuer || claims.sub !== subject || !isChargingId(claims.session_id)) {
    throw new ChargingServiceError(401, 'charging_session_required')
  }
  return createHmac('sha256',key).update(JSON.stringify(['Gridex charging link v1',issuer,subject,claims.session_id])).digest('hex')
}

const traceIdentifier = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export async function callChargingService(subject: string, op: Operation, target: string, body?: object, signal?: AbortSignal, requestId = randomUUID()) {
  let chargingRequestId: string | null = null
  let status: number | null = null
  try {
    const {issuer,api,key,kid} = settings()
    if (!isChargingId(subject)) throw new Error('Invalid Gridex subject')
    const method = body === undefined ? 'GET' : 'POST'
    const bytes = body === undefined ? '' : JSON.stringify(body)
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const iat = Math.floor(Date.now() / 1000)
    const payload = {
      iss: issuer, aud: 'charging-subscription:gridex-customer:v1', sub: subject, iat, exp: iat + 45,
      op, method, target, body_sha256: createHash('sha256').update(bytes).digest('hex'),
    }
    const signed = encode({alg:'HS256',typ:'gridex-charging+jwt',kid}) + '.' + encode(payload)
    const assertion = signed + '.' + createHmac('sha256',key).update(signed).digest('base64url')
    const timeout = AbortSignal.timeout(6000)
    const response = await fetch(api + target,{
      method, redirect:'error', cache:'no-store', signal: signal ? AbortSignal.any([signal,timeout]) : timeout,
      headers: {authorization:'Bearer ' + assertion, ...(body ? {'content-type':'application/json'} : {})},
      ...(body ? {body:bytes} : {}),
    })
    status = response.status
    const upstreamId = response.headers.get('x-request-id')
    if (upstreamId && traceIdentifier.test(upstreamId)) chargingRequestId = upstreamId
    if (op === 'energy.plan' && response.status === 400) throw new ChargingServiceError(400, 'invalid_plan')
    if (op === 'energy.plan' && response.status === 404) throw new ChargingServiceError(404, 'charging_item_not_found')
    if (response.status === 403) throw new ChargingServiceError(403, 'charging_access_denied')
    if (response.status === 400 && ([chargingOrdersPath,chargingVehiclesPath,chargingInvoicesPath].some(path => target.startsWith(path + '?')) ||
      (target.startsWith(chargingFleetCostsPath + '/') && /\/(vehicle-totals|unassigned)\?/.test(target)))) {
      const body = await response.json().catch(() => null)
      if (body?.error === 'INVALID_CURSOR') throw new ChargingServiceError(400, 'charging_cursor_invalid')
    }
    if (response.status === 409 && op === 'energy.plan') {
      const problem = await response.json().catch(() => null)
      if (problem?.error === 'SCHEDULE_SITE_REQUIRED') throw new ChargingServiceError(409, 'schedule_site_required')
      throw new ChargingServiceError(409, 'plan_conflict')
    }
    if (response.status === 409) {
      const code = op === 'charging.read' ? 'charging_link_required' : 'charging_link_attempt_unavailable'
      throw new ChargingServiceError(409, code)
    }
    if (response.status === 404 && op === 'charging.read') {
      const body = await response.json().catch(() => null)
      if (body?.error === 'charging_item_not_found' ||
        (body?.error === 'charging_invoice_unavailable' && target.includes('/invoice?') &&
          [chargingHomeSettlementsPath,chargingOrdersPath].some(path => target.startsWith(path + '/')))) {
        throw new ChargingServiceError(404, body.error)
      }
    }
    if (!response.ok) throw new Error('Charging provider returned an unsupported status')
    return response.status === 204 ? null : await response.json() as unknown
  } catch (error) {
    if (error instanceof ChargingServiceError) throw error
    throw new ChargingServiceError(503, 'charging_unavailable')
  } finally {
    console.info(JSON.stringify({event:'gridex_charging_upstream', requestId, chargingRequestId, operation:op, status}))
  }
}

export function chargingOptions(query: URLSearchParams) {
  const fields = [...query]
  if (new Set(query.keys()).size !== fields.length || fields.some(([key,value]) =>
    key === 'account' ? !isChargingId(value) : key === 'cursor' ? !isChargingCursor(value) : true)) return null
  return {account:query.get('account')?.toLowerCase() ?? null,cursor:query.get('cursor')}
}

export async function loadChargingOverview(subject: string, options: NonNullable<ReturnType<typeof chargingOptions>>, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingOverview> {
  const query = new URLSearchParams()
  if (options.account) query.set('account',options.account)
  if (options.cursor) query.set('cursor',options.cursor)
  const target = chargingOverviewPath + (query.size > 0 ? '?' + query.toString() : '')
  const payload = await callChargingService(subject,'charging.read',target,undefined,signal,requestId)
  try {
    return parseChargingOverview(payload,options.account)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingOrders(subject: string, options: {account: string; cursor: string | null}, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingOrders> {
  const query = new URLSearchParams({account:options.account})
  if (options.cursor) query.set('cursor', options.cursor)
  const payload = await callChargingService(subject, 'charging.read', chargingOrdersPath + '?' + query.toString(), undefined, signal, requestId)
  try {
    return parseChargingOrders(payload, options.account)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingVehicles(subject: string, options: {account: string; cursor: string | null}, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingVehicles> {
  const query = new URLSearchParams({account:options.account})
  if (options.cursor) query.set('cursor', options.cursor)
  const payload = await callChargingService(subject, 'charging.read', chargingVehiclesPath + '?' + query.toString(), undefined, signal, requestId)
  try {
    return parseChargingVehicles(payload, options.account)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingFleetCosts(subject: string, options: {account: string; cursor: string | null}, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingFleetCosts> {
  const query = new URLSearchParams({account:options.account})
  if (options.cursor) query.set('cursor', options.cursor)
  const payload = await callChargingService(subject, 'charging.read', chargingFleetCostsPath + '?' + query.toString(), undefined, signal, requestId)
  try {
    return parseChargingFleetCosts(payload, options.account)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingFleetVehicleCosts(subject: string, options: {account: string; month: string; cursor: string | null}, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingFleetVehicleCosts> {
  if (!isChargingFleetMonth(options.month)) throw new ChargingServiceError(404, 'charging_item_not_found')
  const query = new URLSearchParams({account:options.account})
  if (options.cursor) query.set('cursor', options.cursor)
  const target = chargingFleetCostsPath + '/' + options.month + '/vehicle-totals?' + query.toString()
  const payload = await callChargingService(subject, 'charging.read', target, undefined, signal, requestId)
  try {
    return parseChargingFleetVehicleCosts(payload, options.account, options.month)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingFleetUnassignedCosts(subject: string, options: {account: string; month: string; cursor: string | null}, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingFleetUnassignedCosts> {
  if (!isChargingFleetMonth(options.month)) throw new ChargingServiceError(404,'charging_item_not_found')
  const query = new URLSearchParams({account:options.account})
  if (options.cursor) query.set('cursor', options.cursor)
  const target = `${chargingFleetCostsPath}/${options.month}/unassigned?${query}`
  const payload = await callChargingService(subject,'charging.read',target,undefined,signal,requestId)
  try {
    const page = parseChargingFleetUnassignedCosts(payload,options.account,options.month)
    if (page.nextCursor !== null && page.nextCursor === options.cursor) throw new Error('Repeated unassigned cost cursor')
    return page
  } catch {
    throw new ChargingServiceError(503,'charging_unavailable')
  }
}

export async function loadChargingHomeSettlements(subject: string, options: {account: string; subscription: string; cursor: string | null}, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingHomeSettlements> {
  const { account, subscription, cursor } = options
  if (!isChargingOverviewId(subscription) || (cursor !== null && !isChargingMonth(cursor))) {
    throw new ChargingServiceError(404, 'charging_item_not_found')
  }
  const query = new URLSearchParams({account,subscription})
  if (cursor) query.set('cursor',cursor)
  const payload = await callChargingService(subject, 'charging.read', chargingHomeSettlementsPath + '?' + query, undefined, signal, requestId)
  try {
    return parseChargingHomeSettlements(payload, account, subscription)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingHomeInvoice(subject: string, requested: {account: string; subscription: string; month: string}) {
  const {account,subscription,month} = requested
  if (!isChargingId(account) || !isChargingId(subscription) || !isChargingMonth(month)) {
    throw new ChargingServiceError(404, 'charging_invoice_unavailable')
  }
  const query = new URLSearchParams({account})
  const target = `${chargingHomeSettlementsPath}/${subscription}/${month}/invoice?${query}`
  const invoice = record(await callChargingService(subject, 'charging.read', target))
  const details = chargingInvoiceDetails(invoice)
  const pdfUrl = chargingInvoicePdfUrl(invoice.pdfUrl)
  if (invoice.accountId !== account.toLowerCase() || invoice.subscriptionId !== subscription.toLowerCase() ||
    invoice.month !== month || !pdfUrl) {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
  return {...details,pdfUrl}
}

export async function loadChargingInitialInvoice(subject: string, requested: {account: string; order: string}) {
  const {account,order} = requested
  if (!isChargingId(account) || !isChargingId(order)) throw new ChargingServiceError(404,'charging_invoice_unavailable')

  const query = new URLSearchParams({account:account.toLowerCase()})
  const target = `${chargingOrdersPath}/${order.toLowerCase()}/invoice?${query}`
  const invoice = record(await callChargingService(subject,'charging.read',target))
  const v7 = invoice.termsVersion === 'privat-v7' || invoice.termsVersion === 'sandbox-private-v7'
  const details = chargingInvoiceDetails(invoice,v7 ? 'Gridex El AB' : 'Trafexa Nordic AB')
  const vat = initialInvoiceVat(invoice,v7)
  const pdfUrl = chargingInvoicePdfUrl(invoice.pdfUrl)
  const {periodStartsAt,periodEndsAt} = invoice
  if (invoice.accountId !== account.toLowerCase() || invoice.orderId !== order.toLowerCase() || details.status !== 'paid' ||
    !pdfUrl || !isInvoicePeriodDate(periodStartsAt) || !isInvoicePeriodDate(periodEndsAt) || periodStartsAt >= periodEndsAt ||
    (details.servicePeriod && (details.servicePeriod.startsAt !== periodStartsAt || details.servicePeriod.endsAt !== periodEndsAt))) {
    throw new ChargingServiceError(503,'charging_unavailable')
  }
  return {...details,pdfUrl,periodStartsAt,periodEndsAt,vat}
}

function initialInvoiceVat(invoice: Record<string,unknown>,v7:boolean) {
  if (!v7 && invoice.vat === undefined) return null
  const value = invoice.vat
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (!v7 && invoice.termsVersion !== 'privat-2026-12-11-v6' && invoice.termsVersion !== 'sandbox-private-2026-12-11-v6')) {
    throw new ChargingServiceError(503,'charging_unavailable')
  }
  const {currency,percent,grossMinor,netMinor,taxMinor} = value as Record<string,unknown>
  const money = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  if (currency !== 'SEK' || percent !== 25 || !money(grossMinor) || !money(netMinor) || !money(taxMinor) ||
      netMinor + taxMinor !== grossMinor || Math.round(grossMinor / 5) !== taxMinor) {
    throw new ChargingServiceError(503,'charging_unavailable')
  }
  return {netMinor,taxMinor,grossMinor}
}

function isInvoicePeriodDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
}

function chargingInvoicePdfUrl(value: unknown) {
  const url = approvedDocumentUrl(value,['https://pay.stripe.com'])
  return url && /^\/invoice\/(?:[A-Za-z0-9_-]+\/)+pdf$/.test(new URL(url).pathname) ? url : null
}

function chargingInvoiceDetails(invoice: Record<string, unknown>, issuer?: 'Trafexa Nordic AB' | 'Gridex El AB') {
  try {
    return parseChargingInvoiceDetails(invoice,issuer)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingInvoices(subject: string, {account,cursor}: {account: string | null; cursor: string | null},
  signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>): Promise<ChargingInvoices> {
  const query = new URLSearchParams()
  if (account) query.set('account',account)
  if (cursor) query.set('cursor',cursor)
  const target = chargingInvoicesPath + (query.size ? '?' + query : '')
  const payload = await callChargingService(subject,'charging.read',target,undefined,signal,requestId)
  try {
    return parseChargingInvoices(payload,account,cursor)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}

export async function loadChargingDetail(subject: string, target: ChargingAppTarget, signal?: AbortSignal, requestId?: ReturnType<typeof randomUUID>) {
  const payload = await callChargingService(subject, 'charging.read', '/v1/gridex/' + chargingDetailResource(target), undefined, signal, requestId)
  try {
    return parseChargingDetail(payload, target)
  } catch {
    throw new ChargingServiceError(503, 'charging_unavailable')
  }
}
