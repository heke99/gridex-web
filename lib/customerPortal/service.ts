import { invoiceAdjustments } from '../../packages/mobile-foundation/src/invoiceAdjustments'
import { getGridexApiBaseUrl } from '@/lib/ops/config'
import { customerListPage } from '@/lib/customerPortal/invoicePagination'
import { configuredDocumentOrigins, documentAllowsLookup, invoiceDetail, invoiceDocument } from '@/lib/mobile/customerDetails'
import { loadCustomerDocumentLink } from '@/lib/mobile/customerDocumentLookup'
import { customerAppLinkPath } from '@/packages/mobile-foundation/src/customerAppLink'
import { normalizeCustomerNotification } from './notificationData'
import { CustomerMessageError, customerNotificationPage, isLocalCustomerMessage, readLocalCustomerMessage } from './customerMessages'
import { portalCustomerReferences } from './identityReferences'
import { supplierSwitchStatusLabel } from './statusHelper'
import { customerContractProjection, customerContractProjections } from './contractProjection'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createSupabaseServerClient, getVerifiedServerUser } from '@/lib/supabase/server'
import { isAuthServiceUnavailable } from '@/lib/supabase/authAvailability'
import { OpsError } from '@/lib/ops/errors'
import { meteringDirectionSchema } from '@/lib/ops/meteringQuery'
import {
  fetchOpsCustomerPortalBundle,
  fetchOpsCustomerResource,
  markOpsCustomerNotificationsRead,
  type OpsCustomerReadResource,
  type OpsPortalIdentity,
} from '@/lib/ops/client'
import {
  listOpsCustomerSupportCases,
  listOpsCustomerSupportMessages,
  type OpsCustomerSupportCaseListQuery,
  type OpsCustomerSupportCaseListResponse,
} from '@/lib/ops/client/customerSupport'
import type {
  CustomerDataQuality,
  CustomerDocument,
  CustomerInvoice,
  CustomerLegalAcceptance,
  CustomerMeteringValue,
  CustomerNotification,
  CustomerPortalContract,
  CustomerPortalEvent,
  CustomerPortalOverview,
  CustomerPowerOfAttorney,
  CustomerProfile,
  CustomerSite,
  CustomerStatus,
  CustomerSwitchStatus,
  CustomerSupportMessage,
  CustomerSupportTicket,
} from './types'

type CustomerProfileFallbackRow = {
  user_id: string
  email: string | null
  first_name: string | null
  last_name: string | null
  phone: string | null
}

export class CustomerPortalAccessError extends Error {
  readonly status = 401
  readonly code = 'unauthorized'

  constructor() {
    super('Du behöver logga in för att se dina kunduppgifter.')
    this.name = 'CustomerPortalAccessError'
  }
}

async function getUserOrThrow(supabase: SupabaseClient) {
  const {
    data: { user },
    error,
  } = await getVerifiedServerUser(supabase)

  if (isAuthServiceUnavailable(error)) {
    throw new OpsError('Inloggningen kan inte verifieras just nu. Försök igen om en stund.', 503, { code: 'auth_unavailable' })
  }
  if (!user) {
    throw new CustomerPortalAccessError()
  }

  return user
}

function asText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function authMetadata(user?: User | null): Record<string, unknown> {
  return asRecord(user?.user_metadata)
}

function looksLikeEmail(value: string | null | undefined): boolean {
  return Boolean(value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
}

function pickAuthText(user: User | null | undefined, keys: string[]): string | null {
  const metadata = authMetadata(user)
  return pick(metadata, keys)
}

function mergeProfileWithAuth(
  profile: CustomerProfile,
  user?: User | null
): CustomerProfile {
  const firstName =
    profile.first_name ?? pickAuthText(user, ['first_name', 'firstName', 'given_name'])
  const lastName =
    profile.last_name ?? pickAuthText(user, ['last_name', 'lastName', 'family_name'])
  const computedFullName = [firstName, lastName].filter(Boolean).join(' ') || null
  const authFullName = pickAuthText(user, [
    'full_name',
    'fullName',
    'name',
    'display_name',
    'displayName',
  ])
  const existingFullName = looksLikeEmail(profile.full_name) ? null : profile.full_name

  return {
    ...profile,
    email: profile.email ?? user?.email ?? null,
    first_name: firstName,
    last_name: lastName,
    full_name: existingFullName ?? authFullName ?? computedFullName,
    phone: profile.phone ?? pickAuthText(user, ['phone', 'phone_number', 'phoneNumber']),
  }
}

function profileFromAuth(user: User): CustomerProfile {
  return mergeProfileWithAuth(
    {
      user_id: user.id,
      email: user.email ?? null,
      first_name: null,
      last_name: null,
      full_name: null,
      phone: null,
      language_code: 'sv',
      timezone: 'Europe/Stockholm',
      email_verified_at: user.email_confirmed_at ?? null,
      onboarding_state: user.email_confirmed_at ? 'verified' : 'pending_verification',
      billing_customer_ref: null,
      contract_customer_ref: null,
      metadata: { source: 'auth_user' },
      customer_type: null,
      company_name: null,
      customer_number: null,
      external_customer_id: null,
      portal_identity_id: null,
    },
    user
  )
}

function pick(row: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = asText(row[key])
    if (value) return value
  }
  return null
}

function pickDate(row: Record<string, unknown>, keys: string[]): string | null {
  return pick(row, keys)
}

function requiredCanonicalReference(
  row: Record<string, unknown>,
  field: 'contract_reference' | 'invoice_reference' | 'facility_reference' | 'document_reference' | 'notification_reference',
  code:
    | 'PORTAL_CONTRACT_REFERENCE_MISSING'
    | 'PORTAL_INVOICE_REFERENCE_MISSING'
    | 'PORTAL_SITE_REFERENCE_MISSING'
    | 'PORTAL_DOCUMENT_REFERENCE_MISSING'
    | 'PORTAL_NOTIFICATION_REFERENCE_MISSING',
): string {
  const reference = pick(row, [field])
  if (!reference) {
    const error = new Error(`OPS returnerade en resurs utan ${field}.`) as Error & { code: string; status: number }
    error.code = code
    error.status = 502
    throw error
  }
  return reference
}

function stableEntityId(
  entity: string,
  row: Record<string, unknown>,
  idKeys: string[],
): string {
  const direct = pick(row, idKeys)
  if (direct) return direct
  const error = new Error(`OPS returnerade ${entity} utan canonical referens.`) as Error & { code: string; status: number }
  error.code = `PORTAL_${entity.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_REFERENCE_MISSING`
  error.status = 502
  throw error
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map((item) => item.trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

function mapOpsProfile(
  row: Record<string, unknown> | null,
  fallback: CustomerProfile | null,
  userId: string,
  userEmail?: string | null
): CustomerProfile | null {
  if (!row && fallback) return fallback
  if (!row) return fallback

  const canonicalFirstName = pick(row, ['first_name', 'firstName'])
  const canonicalLastName = pick(row, ['last_name', 'lastName'])
  const firstName = canonicalFirstName ?? fallback?.first_name ?? null
  const lastName = canonicalLastName ?? fallback?.last_name ?? null
  const customerType = pick(row, ['customer_type', 'customerType']) ?? fallback?.customer_type ?? null
  const companyName = pick(row, ['company_name', 'companyName']) ?? fallback?.company_name ?? null
  const computedFullName = [firstName, lastName].filter(Boolean).join(' ') || null
  const canonicalPersonalName = !companyName && customerType !== 'business' &&
    (canonicalFirstName || canonicalLastName) ? computedFullName : null
  const fullName = canonicalPersonalName ?? pick(row, ['display_name']) ?? fallback?.full_name ?? computedFullName

  return {
    user_id: userId,
    email: pick(row, ['email']) ?? fallback?.email ?? userEmail ?? null,
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    phone: pick(row, ['phone']) ?? fallback?.phone ?? null,
    language_code: pick(row, ['language_code']) ?? fallback?.language_code ?? 'sv',
    timezone: fallback?.timezone ?? 'Europe/Stockholm',
    email_verified_at: fallback?.email_verified_at ?? null,
    onboarding_state:
      pick(row, ['onboarding_state', 'onboarding_status', 'status']) ??
      fallback?.onboarding_state ??
      'active',
    billing_customer_ref:
      pick(row, ['billing_customer_ref', 'billing_customer_id']) ??
      fallback?.billing_customer_ref ??
      null,
    contract_customer_ref:
      pick(row, ['customer_number', 'contract_customer_ref']) ??
      fallback?.contract_customer_ref ??
      null,
    customer_number: pick(row, ['customer_number']) ?? fallback?.customer_number ?? null,
    external_customer_id:
      pick(row, ['external_customer_id', 'externalCustomerId']) ??
      fallback?.external_customer_id ??
      null,
    portal_identity_id:
      pick(row, ['portal_identity_id', 'portalIdentityId']) ??
      fallback?.portal_identity_id ??
      null,
    metadata: {},
    customer_type: customerType,
    company_name: companyName,
  }
}

function mapOpsContract(row: Record<string, unknown>, projection: ReturnType<typeof customerContractProjection>): CustomerPortalContract {
  const id = requiredCanonicalReference(row, 'contract_reference', 'PORTAL_CONTRACT_REFERENCE_MISSING')
  return {
    id,
    contract_reference: id,
    facility_reference: projection.facilityReference,
    lifecycle: projection.lifecycle,
    agreement_id: null,
    contract_slug: pick(row, ['offer_reference']),
    contract_name: pick(row, ['contract_name']),
    contract_number: pick(row, ['contract_number']),
    status: projection.status ?? 'unknown',
    customer_status_label: null,
    signed_at: pickDate(row, ['signed_at']),
    starts_at: projection.startDate,
    ends_at: projection.endDate,
    requested_start_date: projection.requestedStartDate,
    confirmed_start_date: projection.confirmedStartDate,
    actual_start_date: projection.actualStartDate,
    billing_provider_key: null,
    contract_provider_key: null,
    contract_external_ref: pick(row, ['contract_number']),
    billing_contract_ref: null,
    price_plan_id: null,
    price_plan_version_id: null,
    contract_price_snapshot_id: null,
    pricing_snapshot: projection.pricing,
    metadata: {},
    created_at: pickDate(row, ['created_at']),
  }
}

function mapOpsSite(row: Record<string, unknown>): CustomerSite {
  const id = requiredCanonicalReference(row, 'facility_reference', 'PORTAL_SITE_REFERENCE_MISSING')
  const address = asRecord(row.address)
  return {
    id,
    site_reference: id,
    address: [pick(address, ['street']), pick(address, ['care_of'])].filter(Boolean).join(', ') || null,
    postal_code: pick(address, ['postal_code']),
    city: pick(address, ['city']),
    facility_id: pick(row, ['facility_id']),
    metering_point_id: pick(row, ['metering_point_id']),
    grid_area_code: pick(row, ['grid_area_code']),
    price_area: pick(row, ['price_area']),
    grid_owner_name: null,
    verification_status: pick(row, ['status']),
    onboarding_status: null,
    data_quality_status: null,
    resolution_status: null,
  }
}

function mapOpsInvoice(row: Record<string, unknown>): CustomerInvoice {
  const invoiceReference = requiredCanonicalReference(row, 'invoice_reference', 'PORTAL_INVOICE_REFERENCE_MISSING')
  return {
    id: invoiceReference,
    invoice_reference: invoiceReference,
    invoice_number: pick(row, ['invoice_number']),
    provider_key: null,
    external_invoice_ref: null,
    currency_code: pick(row, ['currency']),
    invoice_period_start: pickDate(row, ['period_start']),
    invoice_period_end: pickDate(row, ['period_end']),
    issued_at: pickDate(row, ['issued_at']),
    due_at: pickDate(row, ['due_date']),
    paid_at: pickDate(row, ['paid_at']),
    status: pick(row, ['status']) ?? 'unknown',
    ...invoiceAdjustments(row, 'ops'),
    total_amount: asNumber(row.amount_inc_vat),
    vat_amount: asNumber(row.vat_amount),
    ocr_number: null,
    payment_reference: null,
    pdf_url: null,
    pdf_storage_path: null,
    line_items: [],
  }
}

function mapOpsEvent(row: Record<string, unknown>): CustomerPortalEvent {
  return {
    id: stableEntityId('event', row, ['event_reference', 'id', 'event_id']),
    event_type: pick(row, ['event_type', 'type']) ?? 'customer.event',
    title: pick(row, ['title', 'customer_label']),
    summary: pick(row, ['summary', 'message', 'body']),
    status: pick(row, ['status']),
    created_at: pickDate(row, ['created_at', 'occurred_at']) ?? new Date().toISOString(),
    metadata: {},
  }
}

function mapOpsDocument(row: Record<string, unknown>): CustomerDocument {
  const id = requiredCanonicalReference(row, 'document_reference', 'PORTAL_DOCUMENT_REFERENCE_MISSING')
  const version = pick(row, ['version'])
  const documentQuery = version ? `?${new URLSearchParams({ version })}` : ''
  return {
    id,
    document_reference: id,
    contract_reference: pick(row, ['contract_reference']),
    title: pick(row, ['title']),
    document_type: pick(row, ['document_type']),
    status: pick(row, ['status']),
    created_at: pickDate(row, ['created_at']),
    file_url: null,
    download_url: documentAllowsLookup(row, configuredDocumentOrigins())
      ? `/api/web/customer/documents/${encodeURIComponent(id)}/open${documentQuery}` : null,
    version,
  }
}

function acceptanceTitle(type: string) {
  switch (type) {
    case 'terms':
    case 'terms_accepted':
      return 'Allmänna villkor'
    case 'privacy_policy':
    case 'privacy_policy_seen':
      return 'Integritetspolicy'
    case 'withdrawal_info':
    case 'cancellation_right':
      return 'Ångerrätt'
    case 'power_of_attorney':
      return 'Fullmakt för anläggningsuppgifter'
    case 'price_snapshot':
      return 'Prisinformation'
    default:
      return 'Godkännande'
  }
}

function verifiedLegalDocumentUrl(value: unknown): string | null {
  if (typeof value !== 'string' ||
      !/^\/legal\/[a-z0-9_-]+\/[a-z0-9-]+\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) return null
  try {
    const base = new URL(getGridexApiBaseUrl())
    return base.protocol === 'https:' ? new URL(value, base.origin).href : null
  } catch {
    return null
  }
}

function mapOpsLegalAcceptance(row: Record<string, unknown>): CustomerLegalAcceptance {
  const type = pick(row, ['acceptance_type', 'type', 'legal_type']) ?? 'acceptance'
  return {
    id: stableEntityId('acceptance', row, ['acceptance_reference', 'id', 'acceptance_id']),
    acceptance_type: type,
    title: pick(row, ['title', 'name']) ?? acceptanceTitle(type),
    version: pick(row, ['document_version', 'version', 'legal_version', 'version_key']),
    document_reference: pick(row, ['document_reference']),
    document_hash: pick(row, ['document_hash']),
    verified_document_url: verifiedLegalDocumentUrl(row.verified_document_path),
    accepted_at: pickDate(row, ['accepted_at', 'created_at']),
    source: pick(row, ['source', 'accepted_source']),
    status: pick(row, ['status']) ?? 'accepted',
  }
}

function poaScopeLabel(scopes: string[]) {
  const scope = scopes[0] ?? null
  switch (scope) {
    case 'facility_information_lookup':
    case 'facility_data_request':
      return 'Begära anläggningsuppgifter'
    case 'metering_point_lookup':
      return 'Hämta mätpunktsuppgifter'
    case 'supplier_switch':
      return 'Hantera leverantörsbyte'
    case 'metering_values':
      return 'Ta emot mätvärden'
    default:
      return 'Anläggningsuppgifter'
  }
}

function mapOpsPowerOfAttorney(row: Record<string, unknown>): CustomerPowerOfAttorney {
  const scopes = stringArray(row.scopes ?? row.scope ?? row.poa_scope)
  return {
    id: stableEntityId('poa', row, ['power_of_attorney_reference', 'id', 'power_of_attorney_id']),
    status: pick(row, ['status']) ?? 'unknown',
    scopes,
    accepted_at: pickDate(row, ['accepted_at', 'created_at']),
    revoked_at: pickDate(row, ['revoked_at']),
    valid_until: pickDate(row, ['valid_to', 'valid_until', 'expires_at']),
    title: pick(row, ['title', 'name']) ?? poaScopeLabel(scopes),
    version: pick(row, ['version', 'legal_version', 'power_of_attorney_version']),
  }
}

function mapCustomerStatus(row: Record<string, unknown> | null): CustomerStatus | null {
  if (!row) return null
  const supplierSwitch = asRecord(row.supplier_switch ?? row.supplierSwitch)
  const canStart = supplierSwitch.can_dispatch ?? supplierSwitch.canDispatch ?? row.can_start_switch ?? row.canStartSwitch
  return {
    code: pick(row, ['code', 'status']),
    label: pick(row, ['label', 'title']),
    message: pick(row, ['message', 'next_step', 'nextStep']),
    can_start_switch: typeof canStart === 'boolean' ? canStart : null,
  }
}

function mapDataQuality(row: Record<string, unknown> | null): CustomerDataQuality | null {
  if (!row) return null
  return {
    status: pick(row, ['status']),
    issues: stringArray(row.issues ?? row.missing_fields ?? row.missingFields),
  }
}

function mapOpsSwitchStatus(row: Record<string, unknown> | null): CustomerSwitchStatus | null {
  if (!row) return null
  const status = pick(row, ['status', 'switch_status'])?.toLowerCase()
  if (!status || status === 'not_created') return null
  const hasSwitchReference = Boolean(pick(row, ['switch_reference']))
  if (!hasSwitchReference && !supplierSwitchStatusLabel(status)) return null
  return {
    status,
    next_step: pick(row, ['next_step', 'nextStep']),
    requested_start_date: pickDate(row, ['requested_start_date', 'requestedStartDate']),
    confirmed_start_date: pickDate(row, ['confirmed_start_date', 'confirmedStartDate']),
    actual_start_date: pickDate(row, ['actual_start_date', 'actualStartDate']),
    missing_fields: stringArray(row.missing_fields ?? row.missingFields),
    grid_owner_name: pick(row, ['grid_owner_name', 'gridOwnerName']),
    facility_id: pick(row, ['facility_id', 'facilityId']),
    metering_point_id: pick(row, ['metering_point_id', 'meteringPointId']),
  }
}

function mapOpsMeteringValue(row: Record<string, unknown>): CustomerMeteringValue {
  return {
    id: stableEntityId('metering', row, ['metering_value_reference', 'id', 'metering_value_id']),
    direction: meteringDirectionSchema.safeParse(row.direction).data ?? null,
    metering_point_id: pick(row, ['metering_point_id', 'mpan']),
    metering_point_reference: pick(row, ['metering_point_reference']),
    resolution: pick(row, ['resolution']),
    status: pick(row, ['status']),
    facility_id: pick(row, ['facility_id']),
    period_start: pickDate(row, ['period_start', 'from_at', 'start_time']),
    period_end: pickDate(row, ['period_end', 'to_at', 'end_time']),
    quantity_kwh: asNumber(row.quantity_kwh ?? row.kwh ?? row.value),
    quality: pick(row, ['quality', 'quality_status']),
    source: pick(row, ['source']),
  }
}

function mapOpsNotification(row: Record<string, unknown>): CustomerNotification {
  const id = requiredCanonicalReference(row, 'notification_reference', 'PORTAL_NOTIFICATION_REFERENCE_MISSING')
  const notification = normalizeCustomerNotification(row)
  return {
    id,
    notification_reference: id,
    category: pick(row, ['category']) ?? 'portal',
    title: notification.title,
    body: notification.message ?? '',
    is_read: notification.status === 'read',
    read_status: notification.status,
    read_at: notification.readAt,
    created_at: notification.createdAt,
    related_entity_type: notification.entityType,
    related_entity_id: notification.entityId,
    link_href: notification.target ? customerAppLinkPath(notification.target) : null,
    priority: null,
  }
}

export async function getPortalSession(signal?: AbortSignal) {
  const supabase = signal ? await createSupabaseServerClient(signal) : await createSupabaseServerClient()
  const user = await getUserOrThrow(supabase)

  return { supabase, user }
}

export async function getCustomerProfile(
  supabase: SupabaseClient,
  userId: string,
  user?: User | null
): Promise<CustomerProfile | null> {
  const { data, error } = await supabase
    .from('customer_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle<CustomerProfile>()

  if (error) throw new OpsError('Kundprofilen kan inte hämtas just nu.', 503, { code: 'customer_profile_unavailable' })

  if (data) {
    return mergeProfileWithAuth(data, user)
  }

  const { data: fallback, error: fallbackError } = await supabase
    .from('contract_agreements')
    .select('user_id,email,first_name,last_name,phone')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<CustomerProfileFallbackRow>()

  if (fallbackError) throw new OpsError('Kundprofilen kan inte hämtas just nu.', 503, { code: 'customer_profile_unavailable' })

  if (!fallback) {
    return user ? profileFromAuth(user) : null
  }

  const fullName =
    [fallback.first_name, fallback.last_name].filter(Boolean).join(' ') || null

  return mergeProfileWithAuth({
    user_id: fallback.user_id,
    email: fallback.email,
    first_name: fallback.first_name,
    last_name: fallback.last_name,
    full_name: fullName,
    phone: fallback.phone,
    language_code: 'sv',
    timezone: 'Europe/Stockholm',
    email_verified_at: null,
    onboarding_state: 'pending',
    billing_customer_ref: null,
    contract_customer_ref: null,
    metadata: {},
    customer_type: null,
    company_name: null,
    customer_number: null,
    external_customer_id: null,
    portal_identity_id: null,
  }, user)
}

export async function getCustomerTickets(
  supabase: SupabaseClient,
  userId: string,
  verifiedUser?: User,
): Promise<CustomerSupportTicket[]> {
  const result = await getCustomerTicketPage(supabase, userId, { limit: 50 }, verifiedUser)
  return result.data
}

export async function getCustomerTicketPage(
  supabase: SupabaseClient,
  userId: string,
  query: OpsCustomerSupportCaseListQuery = {},
  verifiedUser?: User,
): Promise<OpsCustomerSupportCaseListResponse> {
  const user = verifiedUser ?? await getUserOrThrow(supabase)
  if (user.id !== userId) throw new CustomerPortalAccessError()
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  return await listOpsCustomerSupportCases(identity, query)
}

export async function getTicketMessages(
  supabase: SupabaseClient,
  caseReference: string,
  verifiedUser?: User,
): Promise<CustomerSupportMessage[]> {
  const user = verifiedUser ?? await getUserOrThrow(supabase)
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  const result = await listOpsCustomerSupportMessages(identity, caseReference)
  return result.data
}

export async function getCustomerNotifications(
  supabase: SupabaseClient,
  userId: string,
  profile?: CustomerProfile | null
): Promise<CustomerNotification[]> {
  let query = supabase
    .from('customer_notifications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20)

  const customerNumber = profile?.customer_number ?? profile?.contract_customer_ref
  const email = profile?.email
  if (customerNumber || email) {
    const filters = [`user_id.eq.${userId}`]
    if (customerNumber) filters.push(`customer_number.eq.${customerNumber}`)
    if (email) filters.push(`customer_email.eq.${email}`)
    query = query.or(filters.join(','))
  } else {
    query = query.eq('user_id', userId)
  }

  const { data } = await query
  return (data ?? []) as CustomerNotification[]
}

export function portalIdentityFromProfile(
  user: User,
  profile: CustomerProfile | null
): OpsPortalIdentity {
  return {
    userId: user.id,
    email: user.email ?? profile?.email ?? null,
    ...portalCustomerReferences(profile),
  }
}


export async function getOpsPortalIdentityForUser(
  supabase: SupabaseClient,
  user: User
): Promise<OpsPortalIdentity> {
  const profile = await getCustomerProfile(supabase, user.id, user)
  return portalIdentityFromProfile(user, profile)
}

function unwrapOpsData(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload
  const row = payload as Record<string, unknown>
  return Object.prototype.hasOwnProperty.call(row, 'data') ? row.data : payload
}

function canonicalResourceRows(value: unknown, key: string): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.map(asRecord).filter((row) => Object.keys(row).length > 0)
  const row = asRecord(value)
  const nested = row[key] ?? row.items
  if (Array.isArray(nested)) return nested.map(asRecord).filter((item) => Object.keys(item).length > 0)
  return Object.keys(row).length > 0 ? [row] : []
}

function normalizeCanonicalCustomerResource(
  resource: OpsCustomerReadResource,
  value: unknown,
  input: { localProfile: CustomerProfile | null; user: User; detail: boolean },
): unknown {
  if (resource === 'me') {
    const row = canonicalResourceRows(value, 'profile')[0] ?? null
    return mapOpsProfile(row, input.localProfile, input.user.id, input.user.email ?? null)
  }

  const keyByResource: Record<Exclude<OpsCustomerReadResource, 'me'>, string> = {
    contracts: 'contracts',
    sites: 'sites',
    invoices: 'invoices',
    documents: 'documents',
    'legal-acceptances': 'legal_acceptances',
    'powers-of-attorney': 'powers_of_attorney',
    events: 'events',
    'metering-values': 'metering_values',
    notifications: 'notifications',
  }
  const rows = canonicalResourceRows(value, keyByResource[resource])
  const projections = resource === 'contracts' ? customerContractProjections(rows) : []
  const mapped = rows.map((row, index) => {
    switch (resource) {
      case 'contracts': return mapOpsContract(row, projections[index])
      case 'sites': return mapOpsSite(row)
      case 'invoices': return mapOpsInvoice(row)
      case 'documents': return mapOpsDocument(row)
      case 'legal-acceptances': return mapOpsLegalAcceptance(row)
      case 'powers-of-attorney': return mapOpsPowerOfAttorney(row)
      case 'events': return mapOpsEvent(row)
      case 'metering-values': return mapOpsMeteringValue(row)
      case 'notifications': return mapOpsNotification(row)
    }
  })
  return input.detail ? (mapped[0] ?? null) : mapped
}

async function fetchPortalInvoicePayload(reference: string, documentReference?: string) {
  const { supabase, user } = await getPortalSession()
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  const query = documentReference ? new URLSearchParams({ document_reference: documentReference }) : undefined
  return fetchOpsCustomerResource(identity, 'invoices', reference, query)
}

export async function getPortalInvoiceDetail(reference: string) {
  return invoiceDetail(await fetchPortalInvoicePayload(reference), reference, configuredDocumentOrigins())
}

export async function openPortalInvoiceDocument(reference: string, documentReference: string) {
  return invoiceDocument(await fetchPortalInvoicePayload(reference, documentReference), reference, documentReference, configuredDocumentOrigins())
}

export async function openPortalDocument(reference: string, version?: string, signal?: AbortSignal, contractReference?: string) {
  const { supabase, user } = await getPortalSession(signal)
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  return loadCustomerDocumentLink(identity, reference, configuredDocumentOrigins(), version, signal, contractReference)
}

export async function getEditableCustomerProfile(session: Awaited<ReturnType<typeof getPortalSession>>) {
  const { supabase, user } = session
  const localProfile = await getCustomerProfile(supabase, user.id, user)
  try {
    const identity = portalIdentityFromProfile(user, localProfile)
    const payload = await fetchOpsCustomerResource(identity, 'me')
    const row = canonicalResourceRows(unwrapOpsData(payload), 'profile')[0] ?? null
    return mapOpsProfile(row, localProfile, user.id, user.email ?? null)
  } catch {
    return localProfile
  }
}

export async function getCanonicalCustomerResource(
  resource: OpsCustomerReadResource,
  opaqueId?: string | null,
  listQuery?: string | URLSearchParams | null,
  session?: Awaited<ReturnType<typeof getPortalSession>>,
): Promise<{
  data: unknown
  page?: ReturnType<typeof customerListPage>
  authoritative: true
  read_only: false
  data_freshness: 'live'
}> {
  if (resource === 'invoices' && opaqueId) {
    const payload = await fetchPortalInvoicePayload(opaqueId)
    const detail = invoiceDetail(payload, opaqueId, configuredDocumentOrigins())
    return {
      data: { ...mapOpsInvoice(asRecord(asRecord(unwrapOpsData(payload)).invoice)), lines: detail.lines, documents: detail.documents },
      authoritative: true,
      read_only: false,
      data_freshness: 'live',
    }
  }
  const { supabase, user } = session ?? await getPortalSession()
  const profile = await getCustomerProfile(supabase, user.id, user)
  const identity = portalIdentityFromProfile(user, profile)
  const payload = resource === 'notifications' && !opaqueId && !(listQuery instanceof URLSearchParams)
    ? await customerNotificationPage(user.id, listQuery, cursor => fetchOpsCustomerResource(identity, resource, undefined, cursor))
    : await fetchOpsCustomerResource(identity, resource, opaqueId, listQuery)
  const canonicalData = normalizeCanonicalCustomerResource(resource, unwrapOpsData(payload), {
    localProfile: profile,
    user,
    detail: Boolean(opaqueId),
  })
  const cursor = listQuery instanceof URLSearchParams ? listQuery.get('cursor') : listQuery
  const expectsPage = ['sites', 'legal-acceptances', 'powers-of-attorney', 'contracts', 'events'].includes(resource) &&
    (Boolean(cursor) || Object.hasOwn(asRecord(payload), 'page'))
  return {
    data: canonicalData,
    ...((resource === 'invoices' || resource === 'metering-values' || resource === 'documents' || resource === 'notifications' || expectsPage) ? {
      page: customerListPage(payload, cursor, resource === 'sites' || resource === 'notifications' ? resource : undefined),
    } : {}),
    authoritative: true,
    read_only: false,
    data_freshness: 'live',
  }
}

async function customerHistory<T extends { id: string }>(
  identity: OpsPortalIdentity,
  resource: 'documents' | 'legal-acceptances' | 'powers-of-attorney',
  project: (row: Record<string, unknown>) => T,
  key: (item: T) => string = item => item.id,
) {
  const signal = AbortSignal.timeout(8_000)
  const items = new Map<string, T>()
  const seen = new Set<string>()
  const section = resource.replaceAll('-', '_')
  let cursor: string | null = null
  do {
    try {
      const query = new URLSearchParams({ limit: '100' })
      if (cursor) query.set('cursor', cursor)
      signal.throwIfAborted()
      const payload = await fetchOpsCustomerResource(identity, resource, null, query, signal)
      signal.throwIfAborted()
      for (const row of canonicalResourceRows(unwrapOpsData(payload), section)) {
        const item = project(row)
        items.set(key(item), item)
      }
      cursor = customerListPage(payload, cursor, section).nextCursor
      if (cursor && (seen.has(cursor) || seen.size >= 9)) break
      if (cursor) seen.add(cursor)
    } catch {
      return { rows: [...items.values()], incomplete: true }
    }
  } while (cursor)
  return { rows: [...items.values()], incomplete: Boolean(cursor) }
}

function customerDocumentHistory(identity: OpsPortalIdentity) {
  return customerHistory(identity, 'documents', mapOpsDocument,
    document => JSON.stringify([document.document_reference, document.version]))
}

export async function getCustomerPortalApprovals() {
  const { supabase, user } = await getPortalSession()
  const identity = await getOpsPortalIdentityForUser(supabase, user)
  const [acceptances, powers, documents] = await Promise.all([
    customerHistory(identity, 'legal-acceptances', mapOpsLegalAcceptance),
    customerHistory(identity, 'powers-of-attorney', mapOpsPowerOfAttorney),
    customerDocumentHistory(identity),
  ])
  return {
    legalAcceptances: acceptances.rows,
    legalAcceptancesUnavailable: acceptances.incomplete,
    powersOfAttorney: powers.rows,
    powersOfAttorneyUnavailable: powers.incomplete,
    documents: documents.rows,
    documentListIncomplete: documents.incomplete,
  }
}

export async function getCustomerPortalOverview(
  view?: 'contracts' | 'summary',
  session?: Awaited<ReturnType<typeof getPortalSession>>,
): Promise<CustomerPortalOverview> {
  const { supabase, user } = session ?? await getPortalSession()
  const localProfile = await getCustomerProfile(supabase, user.id, user)
  return loadCustomerOverview(user, localProfile, view)
}

async function loadCustomerOverview(user: User, localProfile: CustomerProfile | null, view?: 'contracts' | 'summary'): Promise<CustomerPortalOverview> {
  const identity = portalIdentityFromProfile(user, localProfile)

  const [support, bundle] = await Promise.all([
    // The verified identity is already resolved. Reusing it removes a second
    // profile query from the support branch without caching customer data.
    view ? { tickets: [], error: null } : listOpsCustomerSupportCases(identity, { limit: 50 }).then(
      (result) => ({ tickets: result.data, error: null }),
      () => ({ tickets: [] as CustomerSupportTicket[], error: 'Supportärenden kan inte hämtas just nu.' }),
    ),
    fetchOpsCustomerPortalBundle(identity, view === 'contracts' ? view : undefined),
  ])

  if (!bundle.profile) {
    throw new Error('OPS portal-bundle saknar den auktoritativa kundprofilen.')
  }

  const profile = mapOpsProfile(bundle.profile, localProfile, user.id, user.email ?? null)
  const projections = customerContractProjections(bundle.contracts)
  const contracts = bundle.contracts.map((row, index) => mapOpsContract(row, projections[index]))
  const sites = bundle.sites.map(mapOpsSite)
  const invoices = bundle.invoices.map(mapOpsInvoice)
  const documents = bundle.documents.map(mapOpsDocument)
  const legalAcceptances = bundle.legalAcceptances.map(mapOpsLegalAcceptance)
  const powersOfAttorney = bundle.powersOfAttorney.map(mapOpsPowerOfAttorney)
  const customerStatus = mapCustomerStatus(bundle.customerStatus)
  const dataQuality = mapDataQuality(bundle.dataQuality)
  const switchStatus = mapOpsSwitchStatus(bundle.switchStatus)

  return {
    verifiedCustomerAccess: Boolean(pick(bundle.profile, ['customer_number', 'external_customer_id', 'externalCustomerId'])),
    profile,
    contracts,
    sites,
    invoices,
    documents,
    legalAcceptances,
    powersOfAttorney,
    customerStatus,
    dataQuality,
    switchStatus,
    meteringValues: view ? [] : bundle.meteringValues.map(mapOpsMeteringValue),
    events: bundle.events.map(mapOpsEvent),
    tickets: support.tickets,
    supportError: support.error,
    notifications: bundle.notifications.map(mapOpsNotification),
    opsAvailable: true,
    opsError: null,
    authoritative: !bundle.bundleStatus?.partial,
    readOnly: false,
    unavailableSections: bundle.bundleStatus?.unavailableSections ?? [],
    dataFreshness: bundle.bundleStatus?.partial ? 'partial' : 'live',
    dataFreshnessMessage: bundle.bundleStatus?.partial ? 'Vissa kunduppgifter kunde inte hämtas just nu.' : null,
  }
}

export async function getVerifiedContractContext(reference: string, session: Awaited<ReturnType<typeof getPortalSession>>) {
  if (!/^[A-Za-z0-9_-]{1,240}$/.test(reference)) return null
  return verifiedContract(reference, await getCustomerPortalOverview('contracts', session))
}

function verifiedContract(reference: string, overview: CustomerPortalOverview) {
  if (!overview.verifiedCustomerAccess || !overview.opsAvailable || overview.unavailableSections?.includes('contracts')) return null
  const matches = overview.contracts.filter(contract => contract.contract_reference === reference)
  if (matches.length !== 1) return null
  const contract = matches[0]
  const sites = contract.facility_reference && !overview.unavailableSections?.includes('sites')
    ? overview.sites.filter(site => site.site_reference === contract.facility_reference) : []
  return { contract, site: sites.length === 1 ? sites[0] : null }
}

export async function getContractDocumentHistory(reference: string) {
  if (!/^[A-Za-z0-9_-]{1,240}$/.test(reference)) return null
  const { supabase, user } = await getPortalSession()
  const profile = await getCustomerProfile(supabase, user.id, user)
  const context = verifiedContract(reference, await loadCustomerOverview(user, profile, 'contracts'))
  if (!context) return null
  const { rows, incomplete } = await customerDocumentHistory(portalIdentityFromProfile(user, profile))
  return {
    ...context,
    documentListIncomplete: incomplete,
    unlinkedDocuments: rows.some(document => !document.contract_reference),
    documents: rows.filter(document => document.contract_reference === reference),
  }
}

export async function markCustomerNotificationsRead(input: {
  notificationIds: string[]
  operationId?: string | null
}, session?: { supabase: SupabaseClient; user: User }): Promise<{ ok: true; opsSynced: boolean; localSynced: boolean; queued: false; receipt: { readAt: string; notificationIds: string[] } }> {
  const { supabase, user } = session ?? await getPortalSession()
  const ids = [...new Set(input.notificationIds.map((id) => id.trim()).filter(Boolean))]
  if (ids.length === 0) throw new Error('Minst en notis måste anges.')
  const operationId = input.operationId?.trim()
  if (!operationId) throw new Error('client_operation_id krävs för skrivoperationer.')
  if (ids.some(isLocalCustomerMessage)) {
    if (ids.length !== 1) throw new CustomerMessageError('Markera ett meddelande i taget.', 400, 'invalid_notification_batch')
    const readAt = await readLocalCustomerMessage(user.id, ids[0])
    return { ok: true, opsSynced: false, localSynced: true, queued: false, receipt: { readAt, notificationIds: ids } }
  }
  const profile = await getCustomerProfile(supabase, user.id, user)
  const identity = portalIdentityFromProfile(user, profile)
  const { readAt } = await markOpsCustomerNotificationsRead(identity, {
    notificationIds: ids,
    operationId,
  })

  return { ok: true, opsSynced: true, localSynced: false, queued: false, receipt: { readAt, notificationIds: ids } }
}
