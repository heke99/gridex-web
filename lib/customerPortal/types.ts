import type { MeteringDirection } from '@/lib/ops/meteringQuery'

import type { OpsCustomerSupportCase, OpsCustomerSupportMessage } from '@/lib/ops/client/customerSupport'
export type CustomerProfile = {
  user_id: string
  email: string | null
  first_name: string | null
  last_name: string | null
  full_name: string | null
  phone: string | null
  language_code: string
  timezone: string
  email_verified_at: string | null
  onboarding_state: string
  billing_customer_ref: string | null
  contract_customer_ref: string | null
  metadata: Record<string, unknown>
  customer_type?: string | null
  company_name?: string | null
  customer_number?: string | null
  external_customer_id?: string | null
  portal_identity_id?: string | null
}

export type CustomerPortalContract = {
  id: string
  contract_reference: string
  facility_reference?: string | null
  lifecycle?: 'current' | 'upcoming' | 'ended' | 'unconfirmed'
  agreement_id: string | null
  contract_slug: string | null
  contract_name: string | null
  contract_number?: string | null
  status: string
  customer_status_label?: string | null
  signed_at: string | null
  starts_at: string | null
  ends_at: string | null
  requested_start_date?: string | null
  confirmed_start_date?: string | null
  actual_start_date?: string | null
  billing_provider_key: string | null
  contract_provider_key: string | null
  contract_external_ref: string | null
  billing_contract_ref: string | null
  price_plan_id?: string | null
  price_plan_version_id?: string | null
  contract_price_snapshot_id?: string | null
  pricing_snapshot: Record<string, unknown>
  metadata: Record<string, unknown>
  created_at: string | null
}

export type CustomerSite = {
  id: string
  site_reference: string
  address: string | null
  postal_code: string | null
  city: string | null
  facility_id: string | null
  metering_point_id: string | null
  grid_area_code: string | null
  price_area: string | null
  grid_owner_name: string | null
  verification_status: string | null
  onboarding_status: string | null
  data_quality_status: string | null
  resolution_status: string | null
}

export type CustomerInvoice = import('../../packages/mobile-foundation/src/invoiceAdjustments').InvoiceAdjustments & {
  id: string
  invoice_reference: string
  invoice_number: string | null
  provider_key: string | null
  external_invoice_ref: string | null
  currency_code: string | null
  invoice_period_start: string | null
  invoice_period_end: string | null
  issued_at: string | null
  due_at: string | null
  paid_at: string | null
  status: string
  total_amount: number | null
  vat_amount: number | null
  ocr_number: string | null
  payment_reference: string | null
  pdf_url: string | null
  pdf_storage_path: string | null
  line_items: unknown[]
}

export type CustomerMeteringValue = {
  id: string
  direction: MeteringDirection | null
  metering_point_id: string | null
  metering_point_reference?: string | null
  resolution?: string | null
  status?: string | null
  facility_id?: string | null
  period_start: string | null
  period_end: string | null
  quantity_kwh: number | null
  quality?: string | null
  source?: string | null
}

export type CustomerPortalEvent = {
  id: string
  event_type: string
  title: string | null
  summary: string | null
  status?: string | null
  created_at: string
  metadata: Record<string, unknown>
}

/** Canonical OPS support records; tenant-local Auth remains independent. */
export type CustomerSupportTicket = OpsCustomerSupportCase
export type CustomerSupportMessage = OpsCustomerSupportMessage

export type CustomerNotification = {
  id: string
  notification_reference: string
  category: string
  title: string
  body: string
  is_read: boolean
  read_status?: 'read' | 'unread' | null
  read_at: string | null
  created_at: string | null
  related_entity_type?: string | null
  related_entity_id?: string | null
  link_href?: string | null
  priority?: string | null
}


export type CustomerDocument = {
  id: string
  document_reference: string
  contract_reference: string | null
  title: string | null
  document_type: string | null
  status: string | null
  created_at: string | null
  file_url: string | null
  download_url?: string | null
  version?: string | null
}

export type CustomerLegalAcceptance = {
  id: string
  acceptance_type: string
  title: string | null
  version: string | null
  document_reference?: string | null
  document_hash?: string | null
  verified_document_url?: string | null
  accepted_at: string | null
  source: string | null
  status: string | null
}

export type CustomerPowerOfAttorney = {
  id: string
  status: string
  scopes: string[]
  accepted_at: string | null
  revoked_at: string | null
  valid_until: string | null
  title: string | null
  version: string | null
}

export type CustomerStatus = {
  code: string | null
  label: string | null
  message: string | null
  can_start_switch: boolean | null
}

export type CustomerDataQuality = {
  status: string | null
  issues: string[]
}

export type CustomerSwitchStatus = {
  status: string
  next_step: string | null
  requested_start_date: string | null
  confirmed_start_date: string | null
  actual_start_date: string | null
  missing_fields: string[]
  grid_owner_name: string | null
  facility_id: string | null
  metering_point_id: string | null
}

export type CustomerPortalOverview = {
  verifiedCustomerAccess: boolean
  supportError?: string | null
  profile: CustomerProfile | null
  contracts: CustomerPortalContract[]
  sites: CustomerSite[]
  invoices: CustomerInvoice[]
  documents: CustomerDocument[]
  legalAcceptances: CustomerLegalAcceptance[]
  powersOfAttorney: CustomerPowerOfAttorney[]
  customerStatus: CustomerStatus | null
  dataQuality: CustomerDataQuality | null
  switchStatus: CustomerSwitchStatus | null
  meteringValues: CustomerMeteringValue[]
  events: CustomerPortalEvent[]
  tickets: CustomerSupportTicket[]
  notifications: CustomerNotification[]
  opsAvailable: boolean
  opsError: string | null
  authoritative: boolean
  readOnly: boolean
  unavailableSections?: string[]
  dataFreshness: 'live' | 'partial'
  dataFreshnessMessage: string | null
}
