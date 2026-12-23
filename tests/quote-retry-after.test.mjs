import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nativeRequire = createRequire(import.meta.url)
const defaultTerms = { binding_months: 0, auto_renew_enabled: false, renewal_term_months: null }
const defaultOption = { price_option_reference: 'synthetic-default', customer_type: 'private', earliest_start_date: '2026-12-01', area_prices: [], ...defaultTerms }

// Execute both actual HTTP handlers and their shared error module. OPS I/O,
// signature verification and admission control are isolated synthetic boundaries;
// no external network, account or business operation is reachable.
function harness(route, { wait = 25, terminalFailure = false, nested = false, localLimit = false, startWindow, observeAbort, knownOffer = true, catalogueEmpty = false, catalogueGate, observeQuote, quoteEnvelope, catalogueTag, quoteTag, catalogueRevision, quoteRevision, onPersist, handoff, contractTerms, priceOptions = [defaultOption], quotedOption = defaultOption.price_option_reference } = {}) {
  const modules = new Map(), counts = { snapshots: 0, quotes: 0 }
  const now = Date.now()
  let upstream
  const boundaries = {
    '@/lib/observability/apiPerformance': { observeApiOperation: (_name, call) => call(), observeCheckoutStep: (_name, call) => call() },
    '@/lib/website/checkoutContextStore': handoff ?? {},
    '@/lib/security/rateLimit': { clientIpFromHeaders: () => '192.0.2.1', checkRateLimit: async () => ({ allowed: !localLimit, resetAt: now + 60_000 }) },
    '@/lib/ops/client': {
      isOpsError: error => load('lib/ops/errors.ts').isOpsError(error),
      getOpsClientStatus: () => ({ configured: true }),
      hasRecentlySeenPublicOffer: () => knownOffer,
      fetchOpsPublicContractsSnapshot: async (_customerType, options) => {
        counts.snapshots++
        if (observeAbort) await observeAbort(options.signal)
        if (catalogueGate) await catalogueGate
        if (catalogueEmpty) return { contracts: [] }
        if (!startWindow) throw upstream
        return { etag: catalogueTag, publication_revision: catalogueRevision, contracts: [{ offer_reference: 'offer_synthetic', customer_types: ['private'], price_options: priceOptions, ...contractTerms }] }
      },
      fetchOpsWebsiteQuoteAutoSelect: async (input, signal) => {
        counts.quotes++
        if (observeQuote) await observeQuote(signal)
        if (observeAbort) await observeAbort(signal)
        if (!startWindow) throw upstream
        assert.equal(input.start_date, '2026-11-30')
        return { start_date: startWindow, resolution_id: 'synthetic-resolution', contract: { offer_reference: 'offer_synthetic' }, priceArea: 'SE3',
          public_contract_etag: quoteTag, publication_revision: quoteRevision,
          price_option_reference: quotedOption, area_price_reference: null, annual_consumption_kwh: 12000,
          estimated_monthly_kwh: 1000, invoice_delivery_method: 'e_invoice', site_count: 1, selected_component_references: [],
          ops_quote_reference: 'synthetic-quote', issued_at: '2026-11-30T12:00:00Z' }
      },
    },
    '@/lib/website/pricingQuote': { MAX_WEBSITE_PRICING_TOKEN_LENGTH: 24_000, websitePricingQuoteConfigured: () => true, verifyWebsitePricingQuote: () => ({ ok: true }), issueWebsitePricingQuote: ({ preview }) => ({ quote: preview, token: 'signed-test-quote' }), quoteToWebsitePricingPreview: (quote, pricing_token) => ({ ...quote, pricing_token }) },
    '@/lib/website/energyAreaToken': { verifyWebsiteEnergyAreaToken: () => ({ ok: true, payload: { quote_ready: true, price_area_code: 'SE3', resolution_id: 'synthetic-resolution' } }) },
    '@/lib/website/canonicalQuoteValidation': { validateCanonicalWebsiteQuote: () => { throw Error('Quote validation must not proceed after failed catalogue check') } },
    '@/lib/website/publicContractDisplay': { buildPublicContractDisplay: () => ({ onlineReady: true }) },
    '@/lib/website/pricingSnapshotStore': { persistWebsitePricingSnapshot: async ({ preview }) => { assert.equal(observeAbort, undefined, 'aborted requests must bypass snapshot storage'); onPersist?.(preview); return 'test-snapshot' } },
  }
  function load(relative) {
    const file = resolve(root, relative)
    if (modules.has(file)) return modules.get(file).exports
    const mod = { exports: {} }; modules.set(file, mod)
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    vm.runInNewContext(code, { module: mod, exports: mod.exports, require(name) {
      if (Object.hasOwn(boundaries, name)) return boundaries[name]
      if (name === 'next/server') return nativeRequire('next/server.js')
      if (name.startsWith('@/') || name.startsWith('.')) {
        const candidate = name.startsWith('@/') ? resolve(root, name.slice(2)) : resolve(dirname(file), name)
        const target = [candidate, candidate + '.ts'].find(path => existsSync(path))
        if (!target) throw Error('Missing dependency: ' + name)
        return load(target)
      }
      throw Error('Unexpected external dependency: ' + name)
    }, Request, Response, Headers, URL, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer,
    ReadableStream, AbortSignal, AbortController, Error, RangeError, TypeError, SyntaxError,
    ...(startWindow ? { Date: class extends Date { constructor(...args) { super(...(args.length ? args : ['2026-11-30T12:00:00Z'])) } } } : {}),
    crypto: webcrypto, process: { env: {} }, console: { error() {} },
    fetch() { throw Error('Network prohibited') }, setTimeout, clearTimeout }, { filename: file })
    return mod.exports
  }
  if (quoteEnvelope) {
    // Exercise the real automatic selection client with a synthetic OPS transport.
    const buildPreview = boundaries['@/lib/ops/client'].fetchOpsWebsiteQuoteAutoSelect
    let preview
    boundaries['@/lib/ops/canonicalJson'] = { canonicalSha256: () => 'synthetic' }
    boundaries['@/lib/ops/validators/openapi'] = { assertWebsiteRequest() {}, assertWebsiteOperationRequest() {} }
    boundaries['./core'] = {
      getVerifiedOpsIntegrationContext: async () => ({}), verifiedOrganizationReference: async () => 'fixture',
      opsRequest: async () => ({ status: 201, payload: quoteEnvelope, headers: new Headers({ 'Preference-Applied': 'earliest-switch-start' }) }),
      observeRuntimeSchemaValidation() {}, extractQuoteRow: payload => payload.data,
      recordValue: value => value, normalizeText: value => typeof value === 'string' ? value.trim() || null : null,
      mapOpsWebsiteQuote: () => preview,
    }
    const fast = load('lib/ops/client/quoteFastPath.ts')
    boundaries['@/lib/ops/client'].fetchOpsWebsiteQuoteAutoSelect = async (input, signal) => {
      preview = await buildPreview(input, signal)
      return fast.fetchOpsWebsiteQuoteAutoSelect(input, signal)
    }
  }
  const { OpsError } = load('lib/ops/errors.ts')
  const details = { code: 'rate_limited', retry_after_seconds: wait, request_id: 'synthetic-upstream', retryable: false }
  upstream = terminalFailure
    ? new OpsError('Synthetic failure', 409, { code: 'idempotency_previous_attempt_failed', retryable: false })
    : new OpsError('Synthetic rate limit', 429, nested ? { error: details } : details)
  const { POST } = load(route)
  return { counts, call: (overrides = {}, signal) => POST(new Request('https://gridex.test/api/checkout/quote', { method: 'POST',
    signal, headers: { 'Content-Type': 'application/json', Origin: 'https://gridex.test' },
    body: JSON.stringify({ customer_type: 'private', offer_reference: 'offer_synthetic', postal_code: '11151', city: 'Stockholm', address: 'Testgatan 1',
      estimated_monthly_kwh: 1000, annual_consumption_kwh: 12000, requested_start_mode: 'earliest_possible',
      quote_attempt_id: '33333333-3333-4333-8333-333333333333', resolution_token: 'synthetic-area-token', pricing_token: 'synthetic-pricing-token', price_area_code: 'SE3', ...overrides }) })) }
}

for (const route of ['app/api/checkout/quote/route.ts', 'app/api/checkout/quote/validate/route.ts']) {
  for (const nested of [false, true]) test(`${route} preserves upstream wait and 429 (${nested ? 'nested' : 'flat'}) without retry`, async () => {
    const h = harness(route, { wait: 25.2, nested })
    const response = await h.call()
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('Retry-After'), '26')
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    const body = await response.json()
    assert.equal(typeof body.error === 'object' ? body.error.code : body.code, 'rate_limited')
    assert.equal(h.counts.snapshots, 1)
    assert.equal(h.counts.quotes, route.includes('/validate/') ? 0 : 1)
  })
  for (const wait of [null, '120', -1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) test(`${route} rejects invalid wait ${String(wait)}`, async () => {
    const response = await harness(route, { wait }).call()
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('Retry-After'), null)
  })
}
test('local quote-validation admission limit exposes its own reset without reaching OPS', async () => {
  const h = harness('app/api/checkout/quote/validate/route.ts', { localLimit: true })
  const response = await h.call()
  assert.equal(response.status, 429)
  const wait = Number(response.headers.get('Retry-After'))
  assert.ok(wait >= 59 && wait <= 60)
  assert.equal(h.counts.snapshots, 0)
})

test('a definitive previous attempt failure lets the next customer action start a fresh quote', async () => {
  const h = harness('app/api/checkout/quote/route.ts', { terminalFailure: true })
  const response = await h.call()
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, 'idempotency_previous_attempt_failed')
  assert.equal(h.counts.quotes, 1)
})

test('a new quote rejects a past start date before any OPS requests', async () => {
  const h = harness('app/api/checkout/quote/route.ts')
  const response = await h.call({ requested_start_mode: 'specific_date', requested_start_date: '2000-01-01' })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error.message, /Startdatumet har passerat/)
  assert.deepEqual(h.counts, { snapshots: 0, quotes: 0 })
})

test('earliest mode verifies the public price window against the effective OPS date', async () => {
  const route = 'app/api/checkout/quote/route.ts'
  const accepted = await harness(route, { startWindow: '2026-12-14' }).call()
  assert.equal(accepted.status, 200)
  assert.equal((await accepted.json()).data.start_date, '2026-12-14')
  const rejected = await harness(route, { startWindow: '2026-11-30' }).call()
  assert.equal(rejected.status, 409)
  assert.equal((await rejected.json()).code, 'price_option_invalid')
})

test('only the selected option with confirmed terms can reach quote storage and signing', async () => {
  const route = 'app/api/checkout/quote/route.ts'
  const contractTerms = { binding_period_months: 12, automatic_renewal: true }
  const fullTerm = { binding_months: 12, auto_renew_enabled: true, renewal_term_months: 12 }
  const priceOptions = [
    { ...defaultOption, latest_start_date: '2026-12-14' },
    { ...defaultOption, ...fullTerm, price_option_reference: 'synthetic-renewal', earliest_start_date: '2026-12-15' },
  ]
  const conflict = await harness(route, { startWindow: '2026-12-14', contractTerms, priceOptions,
    onPersist: () => assert.fail('A conflicting option must not be persisted') }).call()
  assert.equal(conflict.status, 409)
  assert.equal((await conflict.json()).code, 'price_option_terms_unverified')

  let stored
  const available = await harness(route, { startWindow: '2026-12-15', contractTerms, priceOptions,
    quotedOption: 'synthetic-renewal', onPersist: preview => { stored = preview } }).call()
  assert.equal(available.status, 200)
  const payload = (await available.json()).data
  assert.equal(payload.price_option_reference, 'synthetic-renewal')
  assert.deepEqual(payload.price_option_terms, fullTerm)
  assert.deepEqual(JSON.parse(JSON.stringify(stored.price_option_terms)), fullTerm)
})

test('a quote with a conflicting publication or validator requires recalculation before persistence', async () => {
  const route = 'app/api/checkout/quote/route.ts'
  for (const [quoteRevision, quoteTag] of [[81, '"rev82"'], [82, '"rev81"'], [82, 'rev82']]) {
    const response = await harness(route, {
      startWindow: '2026-12-14', catalogueRevision: 82, catalogueTag: 'W/"rev82"', quoteRevision, quoteTag,
      onPersist: () => assert.fail('Conflicting evidence must not be persisted'),
    }).call()
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, 'ops_quote_publication_changed')
  }
  const valid = await harness(route, {
    startWindow: '2026-12-14', catalogueRevision: 82, catalogueTag: 'W/"rev82"', quoteRevision: 82, quoteTag: '"rev82"',
  }).call()
  assert.equal(valid.status, 200)
})

test('aborting a quote forwards cancellation to the catalogue and OPS quote before storage', async () => {
  const controller = new AbortController()
  const signals = []
  const h = harness('app/api/checkout/quote/route.ts', {
    startWindow: '2026-12-14',
    observeAbort: signal => new Promise((resolve, reject) => {
      signals.push(signal)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      if (signals.length === 2) controller.abort()
    }),
  })
  const response = await h.call({}, controller.signal)
  assert.equal(response.status, 499)
  assert.equal(signals.length, 2)
  assert.ok(signals.every(signal => signal.aborted))
})

test('an unknown offering is rejected from the catalogue without an OPS quote', async () => {
  const h = harness('app/api/checkout/quote/route.ts', { knownOffer: false, catalogueEmpty: true })
  assert.equal((await h.call()).status, 404)
  assert.deepEqual(h.counts, { snapshots: 1, quotes: 0 })
})

test('known offers start both reads in parallel while cold offers first await the catalogue', async () => {
  for (const knownOffer of [true, false]) {
    const catalogue = Promise.withResolvers()
    const h = harness('app/api/checkout/quote/route.ts', {
      startWindow: '2026-12-14',
      knownOffer,
      catalogueGate: catalogue.promise,
    })
    const response = h.call()
    await new Promise(resolve => setImmediate(resolve))
    try {
      assert.deepEqual(h.counts, { snapshots: 1, quotes: knownOffer ? 1 : 0 })
    } finally {
      catalogue.resolve()
    }
    assert.equal((await response).status, 200)
    assert.deepEqual(h.counts, { snapshots: 1, quotes: 1 })
  }
})

test('a recently seen offer withdrawn from the current catalogue cancels the speculative quote', async () => {
  let quoteSignal
  const h = harness('app/api/checkout/quote/route.ts', {
    knownOffer: true,
    catalogueEmpty: true,
    observeQuote: signal => new Promise((resolve, reject) => {
      quoteSignal = signal
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }),
  })
  assert.equal((await h.call()).status, 404)
  assert.deepEqual(h.counts, { snapshots: 1, quotes: 1 })
  assert.equal(quoteSignal.aborted, true)
})

test('quote issuance and validation reject overly long streets before reaching OPS', async () => {
  for (const route of ['app/api/checkout/quote/route.ts', 'app/api/checkout/quote/validate/route.ts']) {
    const fixture = harness(route)
    const response = await fixture.call({ address: 'a'.repeat(181) })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error.field, 'address')
    assert.equal(fixture.counts.snapshots + fixture.counts.quotes, 0)
  }
})

const successfulEnvelope = { request_id: 'a0e9bcfd-e357-4211-9924-ffe51ac6a255',
  data: { input: { start_date: '2026-12-06' }, price_option_reference: 'synthetic-default', request_id: 'nested-ignored' } }

test('PROD-215 forwards only the upstream quote envelope ID without changing the saved preview', async () => {
  for (const id of [successfulEnvelope.request_id, undefined, ' ', 42]) {
    let saved
    const h = harness('app/api/checkout/quote/route.ts', {
      startWindow: '2026-12-06', quoteEnvelope: { ...successfulEnvelope, request_id: id }, onPersist: value => { saved = value },
    })
    const response = await h.call()
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.upstream_request_id, id === successfulEnvelope.request_id ? id : null)
    assert.equal('upstream_request_id' in body.data, false)
    assert.equal('upstream_request_id' in saved, false)
  }
})

test('PROD-215 checkout recovery reuses the signed quote without claiming another OPS call', async () => {
  let stored, writes = 0, lookups = 0
  const quote = harness('app/api/checkout/quote/route.ts', {
    startWindow: '2026-12-06', quoteEnvelope: successfulEnvelope,
    handoff: {
      readWebsiteCheckoutHandoff: async () => { lookups++; return stored ?? null },
      prepareWebsiteCheckoutHandoff: async (intent, context, receipt) => {
        assert.equal(intent.quoteAttemptId, '33333333-3333-4333-8333-333333333333')
        assert.equal(context.quoteContext.consumption_profile.annual_kwh, 12000)
        assert.equal(receipt.status, 'issued')
        writes++
        return stored = { token: 'a'.repeat(43), context }
      },
    },
  })
  const profile = { version: 1, source: 'customer_entered', annual_kwh: 12000, monthly_kwh: 1000 }
  const first = await quote.call({ checkout_consumption_profile: profile })
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('Cache-Control'), 'private, no-store')
  const body = await first.json()
  assert.equal(body.checkout_token, 'a'.repeat(43))
  assert.equal(body.data.pricing_token, 'signed-test-quote')
  assert.equal(lookups, 0)
  assert.equal(body.upstream_request_id, successfulEnvelope.request_id)
  assert.deepEqual(await (await quote.call({ checkout_consumption_profile: profile, resume_checkout_attempt: true })).json(), { ...body, upstream_request_id: null })
  assert.deepEqual(quote.counts, { snapshots: 1, quotes: 1 })
  assert.equal(writes, 1)
  assert.equal(lookups, 1)
})

test('PROD-215 a concurrent handoff returning another quote cannot receive the current OPS ID', async () => {
  const h = harness('app/api/checkout/quote/route.ts', {
    startWindow: '2026-12-06', quoteEnvelope: successfulEnvelope,
    handoff: { prepareWebsiteCheckoutHandoff: async (_intent, context) => ({
      token: 'b'.repeat(43), context: { ...context, pricingPreview: { ...context.pricingPreview, ops_quote_reference: 'prior-quote' } },
    }) },
  })
  const response = await h.call({ checkout_consumption_profile: { version: 1, source: 'customer_entered', annual_kwh: 12000, monthly_kwh: 1000 } })
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.data.ops_quote_reference, 'prior-quote')
  assert.equal(body.upstream_request_id, null)
})
