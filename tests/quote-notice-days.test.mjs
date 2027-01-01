import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { default: CustomerApplicationForm } = await import('../components/signup/CustomerApplicationForm.tsx')
const { QUOTE_NOTICE_MISSING } = await import('../lib/website/priceOptionTerms.ts')
const { normalizePublicContractApiPayload } = await import('../lib/website/publicContractContract.ts')
const offer = normalizePublicContractApiPayload(JSON.parse(
  readFileSync(new URL('./fixtures/public-contracts.ops-2026-10-04.1.json', import.meta.url), 'utf8')).data[0])
const [monthOption] = offer.price_options
const oldTerms = { binding_months: 0, auto_renew_enabled: false, renewal_term_months: null }

function form(days, terms) {
  return renderToStaticMarkup(createElement(CustomerApplicationForm, {
    contracts: [{ name: offer.name, value: offer.offer_reference, offerReference: offer.offer_reference, type: offer.type,
      channel: offer.channel, customerType: offer.customer_type, energyDirection: offer.energy_direction, productionPricing: null,
      legal: offer.legal, noticePeriodDays: days, noticePeriodMonths: days ? null : 1,
      priceOptions: [{ ...monthOption, ...(days && { notice_days: days, notice_months: 0 }) }] }],
    selectedValue: offer.offer_reference, customerType: 'private', canSubmit: true, utm: {},
    legalDocumentOrigin: 'https://ops.example.invalid', action: async state => state, onEditQuote() {}, onLegalRefresh() {},
    quoteContext: { address: 'Testgatan 1', postal_code: '11122', city: 'Teststad', price_area_code: 'SE3',
      estimated_monthly_kwh: 100, annual_consumption_kwh: 1200, quote_attempt_id: 'attempt', requested_start_mode: 'earliest_possible' },
    pricingPreview: { contract: { offer_reference: offer.offer_reference }, pricing_token: 'synthetic',
      price_option_reference: monthOption.price_option_reference, price_option_terms: terms },
  }))
}

test('a saved price without notice period asks for a new price when the agreement has days', () => {
  for (const terms of [undefined, oldTerms]) assert.ok(form(14, terms).includes(QUOTE_NOTICE_MISSING))
})
test('a complete price and agreements in months continue as before', () => {
  assert.ok(!form(14, { ...oldTerms, notice_days: 14 }).includes(QUOTE_NOTICE_MISSING))
  for (const terms of [undefined, oldTerms]) assert.ok(!form(null, terms).includes(QUOTE_NOTICE_MISSING))
})
