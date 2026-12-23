import assert from 'node:assert/strict'
import {
  OpsError,
  fetchOpsWebsiteApplicationStatus,
  fetchOpsWebsiteSwitchStatus,
  mapOpsCustomerApplicationResult,
  validateOpsWebsiteQuote,
} from '../lib/ops/client.ts'
import { normalizePublicContractApiPayload } from '../lib/website/publicContractContract.ts'
import { buildPublicContractDisplay } from '../lib/website/publicContractDisplay.ts'
import { GRIDEX_WEBSITE_API_CONTRACT_VERSION } from '../lib/ops/contract.ts'


const TEST_PRICE_OPTION = {
  price_option_reference: 'price_option_runtime', option_code: 'standard', customer_name: 'Standard',
  contract_type: 'variable_monthly', price_type: 'variable_monthly', customer_type: 'both', resolution: 'monthly',
  currency: 'SEK', unit: 'ore_per_kwh', fixed_price: null, markup: 0, monthly_fee: 0,
  binding_months: 0, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null,
  is_default: true, default: true, selection_required: false,
  valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null,
  area_prices: [{ area_price_reference: 'area_price_test_se3', price_area: 'SE3', energy_price_ore_per_kwh: 100, unit: 'ore_per_kwh', valid_from: null, valid_to: null }],
}
const PRODUCTION_PRICE_OPTION = {
  ...TEST_PRICE_OPTION,
  price_option_reference: 'price_option_production_runtime',
  option_code: 'production_quarterly',
  customer_name: 'Produktionsersättning',
  contract_type: 'variable_quarterly',
  price_type: 'variable_quarterly',
  resolution: 'quarterly',
}

const CONTRACT_VERSION = GRIDEX_WEBSITE_API_CONTRACT_VERSION
const BASE_URL = 'https://app.gridex.se/api/v1'
const ORGANIZATION_REFERENCE = 'organization_runtime_test_0123456789'

const validContext = {
  organization_reference: ORGANIZATION_REFERENCE,
  api_client_reference: 'api_client_runtime_test',
  api_version: 'v1',
  authoritative_identity: 'api_key',
  contract_version: CONTRACT_VERSION,
  active_scopes: [
    'integration_context.read',
    'website_quotes.validate',
  ],
  configuration: {
    required_environment_variables: ['GRIDEX_API_KEY'],
    api_base_url: BASE_URL,
    authentication: {
      header: 'Authorization',
      scheme: 'Bearer',
      server_side_only: true,
    },
    openapi_url: `${BASE_URL}/openapi/website-integration-v1.json`,
    customer_portal_openapi_url: `${BASE_URL}/openapi/customer-portal-v1.json`,
    application_reference_location: 'top_level',
  },
  capabilities: {
    website_checkout_ready: true,
    customer_portal_ready: false,
    complete_integration_ready: false,
    missing_website_scopes: [],
    missing_customer_portal_scopes: ['customer_profile.read'],
    missing_recommended_scopes: ['website_market_prices.read'],
  },
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'X-Gridex-Contract-Version': CONTRACT_VERSION,
      ...headers,
    },
  })
}

function quoteValidationInput() {
  return {
    quote_reference: 'quote_runtime_test',
    offer_reference: 'offer_runtime_test',
    customer_type: 'private',
    resolution_id: 'f8249704-7ce8-4885-93cb-fbb9922ed77d',
    annual_consumption_kwh: 5000,
    start_date: '2026-09-01',
    price_option_reference: 'price_option_runtime',
    invoice_delivery_method: 'email',
    selected_component_references: ['component_runtime'],
    site_count: 1,
    price_area: 'SE3',
    grid_area_code: 'GRID-SE3',
    postal_code: '582 22',
  }
}

function quoteValidationResponse(overrides = {}) {
  return {
    data: {
      valid: true,
      quote_reference: 'quote_runtime_test',
      offer_reference: 'offer_runtime_test',
      status: 'active',
      valid_until: '2026-09-01T12:00:00Z',
      resolution_id: 'f8249704-7ce8-4885-93cb-fbb9922ed77d',
      resolver_version: 'resolver-runtime-test',
      geodata_version: 'geodata-runtime-test',
      market_reference: {
        provider: 'runtime-test',
        price_area: 'SE3',
        reference_type: 'preview',
        reference_period: '2026-07',
        price_sek_per_kwh: 0.95,
        price_ore_per_kwh: 95,
        price_ex_vat_sek_per_kwh: 0.76,
        price_ex_vat_ore_per_kwh: 76,
        requested_days: 30,
        included_days: 30,
        period_start: '2026-07-01T00:00:00Z',
        period_end: '2026-07-30T23:59:59Z',
        source_as_of: '2026-07-30T12:00:00Z',
        generated_at: '2026-07-30T12:00:00Z',
        stale_after: '2026-07-30T13:00:00Z',
        effective_stale_at: '2026-07-30T13:00:00Z',
        source_currency: 'SEK',
        unit: 'sek_per_kwh',
        includes_vat: true,
        includes_supplier_fees: false,
        includes_grid_fees: false,
        is_indicative: false,
        is_stale: false,
        fallback_used: false,
        fallback_reason: null,
        source_checksum: null,
      },
      energy_direction: 'consumption',
      price_option_reference: 'price_option_runtime',
      area_price_reference: null,
      invoice_delivery_method: 'email',
      selected_component_references: ['component_runtime'],
      mandatory_component_references: [],
      conditional_component_references: [],
      site_count: 1,
      price_options: [TEST_PRICE_OPTION],
      selected_area_price: {
        price_area: 'SE3',
        energy_price_ore_per_kwh: 95,
        unit: 'ore_per_kwh',
        price_option_reference: 'price_option_runtime',
        area_price_reference: null,
      },
      ...overrides,
    },
    request_id: '11111111-1111-4111-8111-111111111111',
    contract_schema_version: CONTRACT_VERSION,
  }
}

process.env.GRIDEX_API_KEY = 'gridex_runtime_test_secret_value'
process.env.GRIDEX_OPS_API_URL = BASE_URL

const requests = []
const quoteValidationWithoutLegacyExpiry = quoteValidationResponse()
delete quoteValidationWithoutLegacyExpiry.data.valid_until
const queuedResponses = [
  // GET integration context is safely retried once.
  jsonResponse({ error: { code: 'temporary_unavailable', message: 'temporary' } }, 503, { 'Retry-After': '0' }),
  jsonResponse({ data: validContext }),
  jsonResponse(quoteValidationWithoutLegacyExpiry),
  jsonResponse(quoteValidationResponse()),
  jsonResponse(quoteValidationResponse({ offer_reference: 'offer_other' })),
  jsonResponse(quoteValidationResponse({ price_option_reference: 'price_option_other' })),
  jsonResponse({
    data: {
      valid: true,
      quote_reference: 'quote_runtime_test',
    },
    request_id: '33333333-3333-4333-8333-333333333333',
  }),
]

globalThis.fetch = async (url, init = {}) => {
  requests.push({ url: String(url), init })
  const response = queuedResponses.shift()
  assert.ok(response, `unexpected fetch: ${url}`)
  return response
}

await assert.rejects(
  () => validateOpsWebsiteQuote(quoteValidationInput()),
  (error) => error instanceof OpsError && error.status === 502,
)

const validated = await validateOpsWebsiteQuote(quoteValidationInput())
assert.equal(validated.valid, true)
assert.equal(validated.quote_reference, 'quote_runtime_test')
assert.equal(validated.offer_reference, 'offer_runtime_test')
assert.equal(validated.resolution_id, 'f8249704-7ce8-4885-93cb-fbb9922ed77d')
assert.equal(validated.price_option_reference, 'price_option_runtime')
assert.equal(validated.invoice_delivery_method, 'email')
assert.deepEqual(validated.selected_component_references, ['component_runtime'])
assert.equal(validated.site_count, 1)
assert.equal(validated.valid_until, '2026-09-01T12:00:00Z')
assert.equal(requests.filter((request) => request.url.endsWith('/integration/context')).length, 2)
const validationRequest = requests.find((request) => request.url.endsWith('/website/quote/validate'))
assert.ok(validationRequest)
assert.equal(validationRequest.init.method, 'POST')
assert.equal(validationRequest.init.headers.get('Authorization'), 'Bearer gridex_runtime_test_secret_value')
assert.equal(validationRequest.init.headers.get('X-Gridex-Accept-Contract-Version'), null)
assert.deepEqual(JSON.parse(validationRequest.init.body), {
  quote_reference: 'quote_runtime_test',
  offer_reference: 'offer_runtime_test',
  customer_type: 'private',
  resolution_id: 'f8249704-7ce8-4885-93cb-fbb9922ed77d',
  annual_consumption_kwh: 5000,
  start_date: '2026-09-01',
  price_option_reference: 'price_option_runtime',
  invoice_delivery_method: 'email',
  selected_component_references: ['component_runtime'],
  site_count: 1,
  price_area: 'SE3',
  grid_area_code: 'GRID-SE3',
  postal_code: '58222',
})

await assert.rejects(
  () => validateOpsWebsiteQuote(quoteValidationInput()),
  (error) => error instanceof OpsError && error.status === 409 && error.code === 'ops_quote_binding_mismatch',
)
await assert.rejects(
  () => validateOpsWebsiteQuote(quoteValidationInput()),
  (error) => error instanceof OpsError && error.status === 409 && error.code === 'ops_quote_validation_selection_mismatch',
)
await assert.rejects(
  () => validateOpsWebsiteQuote(quoteValidationInput()),
  (error) => error instanceof OpsError && error.status === 502 && error.code === 'canonical_response_schema_invalid',
)

// The published schema requires the property but permits null for fixed prices.
queuedResponses.push(jsonResponse(quoteValidationResponse({ market_reference: null })))
assert.equal((await validateOpsWebsiteQuote(quoteValidationInput())).market_reference, null)
for (const market_reference of [undefined, 'not-an-object']) {
  queuedResponses.push(jsonResponse(quoteValidationResponse({ market_reference })))
  await assert.rejects(() => validateOpsWebsiteQuote(quoteValidationInput()), { status: 502 })
}

const productionContract = normalizePublicContractApiPayload({
  offer_reference: 'offer_production_runtime',
  name: 'Produktionsersättning',
  contract_type: 'variable_quarterly',
  energy_direction: 'production',
    price_options: [PRODUCTION_PRICE_OPTION],
  customer_type: 'both',
  pricing: {
    visibility: {},
    calculation_components: [],
    display_components: [],
    summary_components: [],
    calculation_contract: {
      includes_all_applicable_components: true,
      hidden_components_must_be_calculated: true,
      market_price_supplied_by_ops: true,
    },
  },
  production_pricing: {
    enabled: true,
    compensation_model: 'fixed_compensation',
    resolution: 'quarterly',
    fixed_compensation_ore_per_kwh: 65,
    settlement_mode: 'self_billing',
    billing_direction: 'self_billing',
    metering_point_role: 'production',
  },
})
assert.ok(productionContract)
assert.equal(productionContract.energy_direction, 'production')
assert.equal(productionContract.production_pricing?.resolution, 'quarterly')
const productionDisplay = buildPublicContractDisplay(productionContract)
assert.equal(productionDisplay.ready, true)
assert.equal(productionDisplay.typeLabel, 'Kvartspris')
assert.ok(productionDisplay.description.toLowerCase().includes('produktion'))

assert.equal(normalizePublicContractApiPayload({
  offer_reference: 'offer_invalid_production',
  name: 'Saknar produktionspris',
  contract_type: 'variable_hourly',
  energy_direction: 'production',
    price_options: [PRODUCTION_PRICE_OPTION],
  customer_type: 'both',
  pricing: {},
}), null)
assert.equal(normalizePublicContractApiPayload({
  offer_reference: 'offer_unknown_enum',
  name: 'Okänd kontraktstyp',
  contract_type: 'future_type',
  energy_direction: 'consumption',
    price_options: [TEST_PRICE_OPTION],
  customer_type: 'private',
  pricing: {},
}), null)

const mappedApplication = mapOpsCustomerApplicationResult({
  data: {
    checkout: { outcome: 'agreement_signed', thank_you_ready: true, page_state: 'success', customer_action_required: false, application: { application_number: 'APP-1001', status: 'accepted' }, agreement: { status: 'signed', contract_number: 'C-1001', signed_at: '2026-10-06T10:00:00Z', withdrawal_deadline_at: null, signature_snapshot_sha256: 'a'.repeat(64) }, confirmation_email: { expected: true, status: 'queued' }, status_path: '/api/v1/website/customer-applications/APP-1001' },
    status: 'accepted',
    application_number: 'APP-1001',
    customer_id: 'customer_runtime_1',
    customer_number: 'DX-1001',
    contract_id: 'contract_runtime_1',
    contract_number: 'C-1001',
    offer_reference: 'offer_runtime_test',
    quote_reference: 'quote_runtime_test',
    quote_bound: true,
    energy_direction: 'production',
    price_options: [TEST_PRICE_OPTION],
    missing_fields: [],
    blocking_reasons: [],
    grid_owner_verification_issues: [],
    warnings: [],
    supplier_switch: {
      request_id: null,
      status: 'not_created',
      can_create_request: true,
      can_dispatch: false,
      blockers: ['awaiting_grid_owner_data'],
      next_action: 'create_supplier_switch_request',
    },
    power_of_attorney: { status: 'signed' },
    communication: {
      pending: true,
      source_of_truth: 'communication_logs',
      triggered: [{ event_type: 'agreement_confirmation', status: 'queued', occurred_at: '2026-07-27T12:00:00Z' }],
      queued: [{ event_type: 'agreement_confirmation', status: 'queued' }],
      sent: [],
      failed: [{ event_type: 'grid_owner_request', status: 'failed', code: 'provider_unavailable', message: 'Temporärt fel' }],
    },
    next_action: { code: 'await_automatic_processing', message: 'Ansökan behandlas automatiskt.' },
  },
  request_id: '44444444-4444-4444-8444-444444444444',
  correlation_id: '55555555-5555-4555-8555-555555555555',
})
assert.equal(mappedApplication.supplier_switch.status, 'not_created')
assert.equal(mappedApplication.supplier_switch.next_action, 'create_supplier_switch_request')
assert.equal(mappedApplication.power_of_attorney?.status, 'signed')
assert.equal(mappedApplication.energy_direction, 'production')
assert.equal(mappedApplication.communication?.failed[0]?.code, 'provider_unavailable')
assert.equal(typeof mappedApplication.communication?.triggered[0], 'object')
assert.equal(mappedApplication.communication?.triggered[0]?.event_type, 'agreement_confirmation')
assert.equal(mappedApplication.raw?.power_of_attorney_id, undefined)

const switchEvent = { event_type: 'requested', event_status: 'accepted', message: 'Synthetic switch history', created_at: '2026-09-01T12:00:00Z' }
const switchRequests = []
globalThis.fetch = async (url, init = {}) => {
  const endpoint = new URL(url)
  if (endpoint.pathname.endsWith('/integration/context')) return jsonResponse({ data: validContext })
  assert.ok(endpoint.pathname.endsWith('/website/switch-status'))
  const prefer = new Headers(init.headers).get('Prefer')
  switchRequests.push(prefer)
  // Simulate an older OPS that always returns history and ignores Prefer.
  return jsonResponse({ data: {
    application_number: 'APP-1001', application_status: 'accepted',
    switch: { switch_reference: 'switch_synthetic', status: 'requested', lifecycle_blocked: false, events: [switchEvent] },
    next_step: null, blocking_reasons: [], requested_start_date: null, confirmed_start_date: null, actual_start_date: null,
  } })
}
const defaultSwitch = await fetchOpsWebsiteSwitchStatus('APP-1001')
const receiptSwitch = await fetchOpsWebsiteSwitchStatus('APP-1001', { includeEvents: false })
assert.deepEqual(switchRequests, [null, 'omit-switch-events'])
assert.deepEqual(receiptSwitch, defaultSwitch)
assert.deepEqual(receiptSwitch.switch.events, [switchEvent])

const applicationFixture = {
  application_number: 'APP-1001', status: 'processing', stage: 'integration', supplier_switch_status: 'unknown',
  missing_customer_action: false, automation: { status: 'not_started', attempts: 0, max_attempts: 0 },
  communication: { pending: false, source_of_truth: 'tenant_email_outbox+communication_logs', triggered: [], queued: [], sent: [], failed: [] },
  checkout: {
    outcome: 'application_received', thank_you_ready: false, page_state: 'processing', customer_action_required: false,
    application: { application_number: 'APP-1001', status: 'processing' },
    agreement: { status: null, contract_number: null, signed_at: null, withdrawal_deadline_at: null, signature_snapshot_sha256: null },
    confirmation_email: { expected: false, status: 'not_expected' }, status_path: null,
  },
}
const fullWebhook = { status: 'sent', fanout_status: 'completed', queued: 0, sent: 1, failed: 0, attempts: 1 }
const applicationRequests = []
let variant = 'compact'
globalThis.fetch = async (url, init = {}) => {
  const endpoint = new URL(url)
  if (endpoint.pathname.endsWith('/integration/context')) return jsonResponse({ data: validContext })
  assert.ok(endpoint.pathname.endsWith('/website/customer-applications/APP-1001'))
  applicationRequests.push(new Headers(init.headers).get('Prefer'))
  const data = structuredClone(applicationFixture)
  if (variant === 'legacy') data.webhook = fullWebhook
  if (variant === 'malformed') delete data.supplier_switch_status
  return jsonResponse({ data, request_id: 'synthetic', contract_schema_version: CONTRACT_VERSION }, 200,
    variant === 'legacy' || variant === 'unacknowledged' ? {} : { 'Preference-Applied': 'omit-webhook-diagnostics' })
}
const statusOptions = { includeWebhookDiagnostics: false }
const compactStatus = await fetchOpsWebsiteApplicationStatus('APP-1001', statusOptions)
assert.equal(compactStatus.status, 'processing')
assert.equal(Object.hasOwn(compactStatus.raw, 'webhook'), false)
variant = 'legacy'
const legacyStatus = await fetchOpsWebsiteApplicationStatus('APP-1001', statusOptions)
assert.deepEqual(legacyStatus, { ...compactStatus, raw: { ...compactStatus.raw, webhook: fullWebhook } })
variant = 'malformed'
await assert.rejects(() => fetchOpsWebsiteApplicationStatus('APP-1001', statusOptions), error => error.status === 502)
variant = 'unacknowledged'
await assert.rejects(() => fetchOpsWebsiteApplicationStatus('APP-1001', statusOptions), error => error.status === 502)
assert.deepEqual(applicationRequests, Array(4).fill('omit-webhook-diagnostics'))

console.log('Website API runtime contract tests passed')
