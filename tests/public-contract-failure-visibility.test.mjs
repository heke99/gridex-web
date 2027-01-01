import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as customerType from '../lib/website/customerType.ts'
import { lockedLegalDocumentLinks } from '../lib/website/lockedLegalDocumentLinks.ts'
import * as checkoutAddress from '../lib/website/checkoutAddress.ts'
import { invoiceContactErrors } from '../lib/website/invoiceContact.ts'
import { CUSTOMER_CATALOG_PAUSED_NOTICE } from '../lib/website/customerFacingCopy.ts'
import * as priceOptionTerms from '../lib/website/priceOptionTerms.ts'
import { checkoutRateLimitResponse } from '../lib/website/checkoutRateLimit.ts'

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
}

const home = read('app/(public)/page.tsx')
assert.match(home, /let contractsLoadError: string \| null = null/)
assert.match(home, /contractsLoadError = `Elavtalen kunde inte hämtas just nu\. Supportreferens:/)
assert.match(home, /feed_loaded_with_blocked_contracts/)
assert.match(home, /Publicerade elavtal kan inte visas just nu\. Supportreferens:/)
assert.match(home, /contractsLoadError=\{contractsLoadError\}/)

const contractsPage = read('app/(public)/elavtal/page.tsx')
assert.match(contractsPage, /let blockedFeed = false/)
assert.match(contractsPage, /Supportreferens:/)
assert.match(contractsPage, /!loadError && !blockedFeed && !stale && cards.length === 0/)

const calculator = read('components/ElectricityCalculator.tsx')
assert.match(calculator, /contractsLoadError\?: string \| null/)
assert.match(calculator, /contractsLoadError = null/)
assert.match(calculator, /contractsLoadError \?\? "Det finns inga aktuella elavtal/)

const items = [
  { offer_reference: 'private-offer', customer_types: ['household'], name: 'Privat' },
  {
    offer_reference: 'business-offer', customer_types: ['company'], name: 'Företag', energy_direction: 'production',
    price_options: [{ option_id: 'region-price', binding_months: 0, auto_renew_enabled: false, renewal_term_months: null }],
    pricing_components: [{ component_key: 'spot' }],
  },
  { offer_reference: 'both-offer', customer_types: ['both'], name: 'Båda' },
]
const cards = items.map(contract => ({
  contract,
  display: { onlineReady: true, headline: contract.name, rows: [], ctaHref: `/teckna-avtal?offer=${contract.offer_reference}` },
}))

function loadModule(file, modules, globals = {}) {
  const mod = { exports: {} }
  const compiled = ts.transpileModule(read(file), {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  runInNewContext(compiled, { require: name => modules[name] ?? {}, module: mod, exports: mod.exports, URL, ...globals })
  return mod.exports
}

function loadPage(file, liveSignupEnabled, {
  checkoutContext, loadFeed, liveContracts = [], feedLogging = { logWebsitePublicContractFeedError: () => {} },
} = {}) {
  const jsx = (type, props) => ({ type, props })
  const modules = {
    'node:crypto': { randomUUID },
    react: { Suspense: 'Suspense' },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'next/link': { default: 'a' },
    'next/navigation': { redirect: url => { throw new Error(url) } },
    'next/headers': { headers: async () => new Headers() },
    '@/components/ElectricityCalculator': { default: 'ElectricityCalculator' },
    '@/components/signup/SignupFlowClient': { default: 'SignupFlowClient' },
    '@/components/seo/FaqJsonLd': { default: 'FaqJsonLd' },
    '@/components/faq/FaqList': { default: 'FaqList' },
    '@/lib/ops/client': {
      getOpsClientStatus: () => ({ configured: true, liveSignupEnabled }), isOpsError: () => false,
      fetchOpsPublicContractsSnapshot: async () => ({ contracts: liveContracts }),
    },
    '@/lib/ops/config': { getGridexApiBaseUrl: () => 'https://ops.example.invalid/api/v1' },
    '@/lib/security/rateLimit': { checkRateLimit: async () => ({ allowed: true }) },
    '@/lib/website/lockedLegalDocumentLinks': { lockedLegalDocumentLinks },
    '@/lib/website/checkoutAddress': checkoutAddress,
    '@/lib/website/invoiceContact': { invoiceContactErrors },
    '@/lib/website/publicContractDisplay': { isPublicContractReady: () => true },
    '@/lib/website/requestedStart': { PAST_REQUESTED_START_MESSAGE: 'Startdatumet har passerat', parseRequestedStartSelection: ({ requestedDate }) => requestedDate === '2000-01-01' ? ({ ok: false, code: 'requested_start_date_past' }) : ({ ok: true, value: { mode: 'earliest_possible' } }) },
    '@/lib/website/signupValidation': { digitsOnly: value => value.replace(/\D/g, ''), normalizePhoneToE164: () => null },
    '@/lib/website/customerType': customerType,
    '@/lib/website/customerFacingCopy': { CUSTOMER_CATALOG_PAUSED_NOTICE },
    '@/lib/website/priceOptionTerms': priceOptionTerms,
    '@/lib/website/publicContractFeed': {
      ...feedLogging,
      loadWebsitePublicContractFeed: loadFeed ?? (async () => ({ contracts: items, cards, state: 'feed_loaded_with_contracts', snapshot: { stale: false } })),
    },
    '@/lib/website/checkoutContextStore': { readWebsiteCheckoutContext: async () => checkoutContext },
    '@/lib/website/publicPricingVisibility': { sanitizePricingComponentsBeforeAreaResolution: () => [] },
    '@/lib/supabase/server': { createSupabaseServerActionClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) },
    '@/lib/content/faq': { faqByIds: () => [], checkoutFaqItems: [] },
  }
  modules['@/lib/seo/publicMetadata'] = loadModule('lib/seo/publicMetadata.ts', {
    './content': { SITE_OG_IMAGE: { url: 'https://gridex.se/brand/gridex-og.png' } },
  })
  modules['@/components/BusinessContracts'] = loadModule('components/BusinessContracts.tsx', modules)
  return loadModule(file, modules).default
}

function flatten(node) {
  if (Array.isArray(node)) return node.flatMap(flatten)
  if (!node || typeof node !== 'object') return []
  if (typeof node.type === 'function') return flatten(node.type(node.props))
  return [node, ...flatten(node.props?.children)]
}

async function renderCatalogue(page) {
  const shell = await page()
  const boundary = shell.props.children.find(node => node.type === 'Suspense')
  const intro = flatten(shell.props.children.slice(0, shell.props.children.indexOf(boundary)))
  assert.ok(intro.some(node => node.type === 'section'))
  for (const slug of ['foretag', 'fastighetsagare']) {
    assert.ok(intro.some(node => node.type === 'a' && node.props.href === `/elavtal/${slug}`))
  }
  assert.equal(boundary.props.fallback.props.role, 'status')
  const catalogue = boundary.props.children
  return flatten(await catalogue.type(catalogue.props))
}

const catalog = 'app/(public)/elavtal/page.tsx'
const open = await renderCatalogue(loadPage(catalog, true))
const paused = await renderCatalogue(loadPage(catalog, false))
assert.ok(open.some(node => node.props?.href === '/teckna-avtal?offer=business-offer'))
assert.ok(!paused.some(node => node.props?.href?.startsWith('/teckna-avtal')))
const catalogLabels = open.filter(node => node.type === 'p' && node.props?.children?.[0]?.startsWith?.('För '))
assert.deepEqual(catalogLabels.map(node => node.props.children.join('')), [
  'För privatkunder.', 'För företag.', 'För privatkunder och företag.',
])
assert.ok(open.some(node => node.props?.children === 'Aktuellt'))

const internalMarker = 'synthetic-internal-catalogue-metadata'
const publicOnly = await renderCatalogue(loadPage(catalog, true, {
  loadFeed: async () => ({
    state: 'feed_loaded_with_contracts',
    contracts: items,
    cards: [{ ...cards[0], contract: { ...items[0], internalNote: internalMarker } }],
    snapshot: { stale: false, upstream_request_id: internalMarker },
  }),
}))
assert.ok(publicOnly.some(node => node.props?.children === items[0].name))
for (const node of publicOnly) {
  const { children, ...attributes } = node.props ?? {}
  assert.ok(!JSON.stringify(attributes).includes(internalMarker))
  const text = [children].flat().filter(child => typeof child === 'string').join('')
  assert.ok(!text.includes(internalMarker))
}

for (const [contracts, availableCards] of [[items, cards], [[], []]]) {
  const staleCatalog = loadPage(catalog, true, {
    loadFeed: async () => ({ contracts, cards: availableCards, snapshot: { stale: true } }),
  })
  const visible = await renderCatalogue(staleCatalog)
  assert.ok(visible.some(node => node.props?.children === CUSTOMER_CATALOG_PAUSED_NOTICE))
  assert.ok(!visible.some(node => ['Aktuellt', 'Inga elavtal finns att visa just nu'].includes(node.props?.children)))
  assert.ok(!visible.some(node => node.props?.href?.startsWith('/teckna-avtal')))
  assert.equal(visible.filter(node => node.type === 'article').length, availableCards.length)
}
const expiredCatalog = loadPage(catalog, true, { loadFeed: async () => { throw new Error('Expired snapshot') } })
const expired = await renderCatalogue(expiredCatalog)
assert.ok(expired.some(node => node.props?.children === 'Avtalen kan inte laddas just nu'))
assert.ok(!expired.some(node => node.type === 'article' || node.props?.href?.startsWith('/teckna-avtal')))

const upstreamError = Object.assign(new Error('synthetic service detail'), {
  status: 503, code: 'synthetic_outage', requestId: 'REQ-SYNTHETIC', correlationId: 'CORR-SYNTHETIC',
})
const upstreamCorrelationError = Object.assign(new Error('synthetic service detail'), {
  status: 503, code: 'synthetic_outage', requestId: null, correlationId: 'CORR-ONLY',
})
const blocked = {
  state: 'feed_loaded_with_blocked_contracts',
  contracts: [],
  cards: [],
  snapshot: { stale: false, publication_revision: 98 },
}
for (const { label, error, feed, expected } of [
  { label: 'fetch failure without upstream ID', error: new Error('synthetic transport detail'), expected: /^[0-9A-F]{8}$/ },
  { label: 'upstream request ID', error: upstreamError, expected: 'REQ-SYNTHETIC' },
  { label: 'upstream correlation ID', error: upstreamCorrelationError, expected: 'CORR-ONLY' },
  { label: 'blocked publication', feed: blocked, expected: 'PUB-98' },
  {
    label: 'blocked publication with a blank upstream request header',
    feed: { ...blocked, snapshot: { ...blocked.snapshot, upstream_request_id: '', upstream_correlation_id: 'CORR-PUB' } },
    expected: 'CORR-PUB',
  },
  { label: 'blocked publication without revision', feed: { ...blocked, snapshot: { stale: false, publication_revision: null } }, expected: /^[0-9A-F]{8}$/ },
  { label: 'authoritative empty publication', feed: { ...blocked, state: 'feed_loaded_empty' }, expected: null },
]) {
  const entries = []
  const feedLogging = loadModule('lib/website/publicContractFeed.ts', {
    'node:crypto': { randomUUID },
    'next/cache.js': { unstable_cache: read => read },
    '@/lib/ops/client': {
      isOpsError: value => [upstreamError, upstreamCorrelationError].includes(value),
      isTransientOpsError: () => Boolean(error),
    },
  }, {
    Error,
    console: {
      error: (_message, details) => entries.push({ level: 'error', details }),
      warn: (_message, details) => entries.push({ level: 'warn', details }),
    },
  })
  const nodes = await renderCatalogue(loadPage(catalog, true, {
    feedLogging,
    loadFeed: async () => {
      if (error) throw error
      return feed
    },
  }))
  const texts = nodes.flatMap(node => [node.props?.children].flat())
  const supportReferences = nodes.flatMap(node => {
    const children = node.props?.children
    return Array.isArray(children) && children[0] === 'Supportreferens: ' ? [children[1]] : []
  })
  if (expected === null) {
    assert.deepEqual(supportReferences, [], label)
    assert.deepEqual(entries, [], label)
    assert.ok(texts.includes('Inga elavtal finns att visa just nu'), label)
    continue
  }
  assert.equal(supportReferences.length, 1, label)
  assert.equal(entries.length, 1, label)
  const [reference] = supportReferences
  assert.equal(entries[0].details.support_reference, reference, label)
  assert.equal(entries[0].level, error ? 'error' : 'warn', label)
  if (typeof expected === 'string') assert.equal(reference, expected, label)
  else assert.match(reference, expected, label)
  if (error) assert.equal(entries[0].details.message, error.message, label)
  if (feed) assert.equal(entries[0].details.publication_revision, feed.snapshot.publication_revision, label)
  assert.ok(!texts.includes('Inga elavtal finns att visa just nu'), label)
  assert.ok(!JSON.stringify(nodes).includes('synthetic service detail'), label)
  assert.ok(!nodes.some(node => node.props?.href?.startsWith('/teckna-avtal')), label)

  if (error === upstreamError) {
    feedLogging.logWebsitePublicContractFeedError('existing catalogue caller', error)
    assert.equal(entries[1].details.request_id, error.requestId, label)
    assert.ok(!Object.hasOwn(entries[1].details, 'support_reference'), label)
  }
}

let releaseHomeFeed
let homeFeedLoads = 0
const pendingHomeFeed = new Promise(resolve => { releaseHomeFeed = resolve })
const homePage = loadPage('app/(public)/page.tsx', true, { loadFeed: () => { homeFeedLoads++; return pendingHomeFeed } })()
assert.equal(homeFeedLoads, 0)
const homeBoundary = homePage.props.children.find(node => node.type === 'Suspense')
assert.equal(homeBoundary.props.fallback.props.id, 'rakna-elpris')
const renderHomeCalculator = homeBoundary.props.children.type()
assert.equal(homeFeedLoads, 1)
assert.ok(flatten(homePage.props.children.filter(node => node !== homeBoundary)).some(node => node.type === 'h1'))
releaseHomeFeed({ contracts: items, state: 'feed_loaded_with_contracts', snapshot: { stale: false } })
const homeCalculator = await renderHomeCalculator
assert.equal(homeCalculator.type, 'ElectricityCalculator')
assert.deepEqual(JSON.parse(JSON.stringify(homeCalculator.props.contracts[1])), {
  name: 'Företag', value: 'business-offer', offerReference: 'business-offer',
  energyDirection: 'production', customerTypes: ['company'],
})
const staleHome = loadPage('app/(public)/page.tsx', true, {
  loadFeed: async () => ({ contracts: items, state: 'feed_loaded_with_contracts', snapshot: { stale: true } }),
})()
const staleHomeCalculator = await staleHome.props.children.find(node => node.type === 'Suspense').props.children.type()
assert.equal(staleHomeCalculator.props.contractsLoadError, CUSTOMER_CATALOG_PAUSED_NOTICE)

const signupFile = 'app/(public)/teckna-avtal/page.tsx'
const signup = loadPage(signupFile, true)
const findSignupFlow = page => flatten(page).find(node => node.type === 'SignupFlowClient')
for (const [offer, expected] of [['private-offer', 'private'], ['business-offer', 'business'], ['both-offer', 'private']]) {
  const flow = findSignupFlow(await signup({ searchParams: Promise.resolve({ offer }) }))
  assert.equal(flow.props.initialSelectedValue, offer)
  assert.equal(flow.props.initialCustomerType, expected)
  assert.equal(flow.props.legalDocumentOrigin, 'https://ops.example.invalid')
  assert.ok(flow.props.contracts.every(contract => !Object.hasOwn(contract, 'priceOptions')))
}

const quoteContext = { quoteReference: 'previous-quote' }
const checkoutRequest = { searchParams: Promise.resolve({ checkout: 'saved-checkout' }) }
for (const [stale, contracts] of [[true, items], [false, items], [false, []]]) {
  const reopened = loadPage(signupFile, true, {
    checkoutContext: { selectedOffer: 'business-offer', customerType: 'business', quoteContext },
    loadFeed: async () => ({ contracts, snapshot: { stale } }),
  })
  const flow = findSignupFlow(await reopened(checkoutRequest))
  assert.equal(flow.props.canSubmit, !stale && contracts.length > 0)
  assert.equal(flow.props.contractsLoadError, stale ? CUSTOMER_CATALOG_PAUSED_NOTICE : null)
  assert.equal(flow.props.initialQuoteContext, contracts.length ? quoteContext : null)
}
for (const customerType of ['private', 'business']) {
  const restoreSignup = loadPage(signupFile, true, {
    checkoutContext: { selectedOffer: 'business-offer', customerType, quoteContext },
  })
  const restoredPage = await restoreSignup(checkoutRequest)
  const restoredFlow = findSignupFlow(restoredPage)
  assert.equal(restoredFlow.props.initialCustomerType, 'business')
  assert.equal(restoredFlow.props.initialQuoteContext, customerType === 'business' ? quoteContext : null)
  if (customerType === 'private') {
    assert.match(JSON.stringify(restoredPage), /Det valda avtalet kunde inte verifieras automatiskt/)
  }
}

let invalidLinkFeedLoads = 0
const invalidLinkSignup = loadPage(signupFile, true, { loadFeed: async () => { invalidLinkFeedLoads++ } })
for (const searchParams of [{ offer: ['private-offer', 'business-offer'] }, { checkout: ['first', 'second'] }]) {
  await assert.rejects(invalidLinkSignup({ searchParams: Promise.resolve(searchParams) }), {
    message: '/teckna-avtal?error=invalid_link',
  })
}
assert.equal(invalidLinkFeedLoads, 0)
const retryPage = await signup({ searchParams: Promise.resolve({ error: 'invalid_link' }) })
assert.match(JSON.stringify(retryPage), /Teckningslänken innehåller flera värden/)
assert.ok(findSignupFlow(retryPage).props.contracts.length > 0)
const defaultFlow = findSignupFlow(await signup({}))
assert.equal(defaultFlow.props.initialSelectedValue, 'private-offer')
const oldOptions = defaultFlow.props.contracts.map((contract, i) => ({
  ...contract, priceOptions: items[i].price_options ?? [],
}))
const bytesRemoved = Buffer.byteLength(JSON.stringify(oldOptions)) - Buffer.byteLength(JSON.stringify(defaultFlow.props.contracts))
assert.ok(bytesRemoved > 0)

const lockedBundle = '00000000-0000-4000-8000-000000000007'
const lockedModule = '00000000-0000-4000-8000-000000000008'
const powerOfAttorney = {
  requirement_code: 'power_of_attorney', document_type: 'power_of_attorney', acceptance_mode: 'accept', required: true,
  label: 'Fullmakt', description: 'Obligatorisk fullmakt', document_reference: 'locked-reference', document_version: 'v1',
  document_hash: 'a'.repeat(64), legal_bundle_version_id: lockedBundle, module_keys: ['power_of_attorney'],
  source_document_ids: [lockedModule], primary_document_id: lockedModule, public_url: null,
}
const guarded = loadPage(signupFile, true, { liveContracts: [{ ...items[0], power_of_attorney_required: true, legal: {
  immutable: true, legal_bundle_version_id: lockedBundle, legal_bundle_reference: 'tenant-locked-reference',
  customer_documents: [powerOfAttorney], module_versions: [{
    id: lockedModule, module_key: 'power_of_attorney', legal_bundle_version_id: lockedBundle, url: null,
  }],
} }] })
const guardedFlow = findSignupFlow(await guarded({}))
const explicitConsent = new FormData()
explicitConsent.set('selected_offer', 'private-offer')
explicitConsent.set('customer_type', 'private')
explicitConsent.set('legal_bundle_version', lockedBundle)
explicitConsent.set('legal_acceptance:power_of_attorney', 'on')
const stopped = await guardedFlow.props.action({}, explicitConsent)
assert.equal(stopped.step, 1)
assert.match(stopped.fieldErrors.legal, /Fullmakten för den här avtalsversionen går inte att öppna/)

console.log(`public-contract visibility and signup tests passed (${bytesRemoved} fewer JSON bytes in synthetic client payload)`)

for (const [separateEmail, separateAddress] of [[true, false], [false, true], [true, true]]) {
  const fields = new FormData()
  for (const [key, value] of explicitConsent) fields.set(key, value)
  fields.set('separate_invoice_email', separateEmail ? 'on' : '')
  fields.set('separate_billing_address', separateAddress ? 'on' : '')
  const incomplete = await guardedFlow.props.action({}, fields)
  assert.deepEqual(Object.keys(incomplete.fieldErrors).sort(), [
    ...(separateEmail ? ['invoice_email'] : []),
    ...(separateAddress ? ['billing_street', 'billing_postal_code', 'billing_city', 'billing_country'] : []),
  ].sort())
  if (separateEmail) fields.set('invoice_email', 'invoice@example.invalid')
  if (separateAddress) {
    fields.set('billing_street', 'Testgatan 1')
    fields.set('billing_postal_code', '111 22')
    fields.set('billing_city', 'Teststad')
    fields.set('billing_country', 'SE')
  }
  const acceptedFields = await guardedFlow.props.action({}, fields)
  assert.match(acceptedFields.fieldErrors.legal, /Fullmakten/)
}

const expiredStartPage = await loadPage(signupFile, true, {
  checkoutContext: { selectedOffer: 'private-offer', customerType: 'private',
    quoteContext: { requested_start_mode: 'specific_date', requested_start_date: '2000-01-01' },
    pricingPreview: { pricing_token: 'expired-start-quote' },
  },
})(checkoutRequest)
assert.match(JSON.stringify(expiredStartPage), /Startdatumet har passerat/)
assert.equal(findSignupFlow(expiredStartPage).props.initialPricingPreview, null)

const outdatedConsent = new FormData()
for (const [key, value] of explicitConsent) outdatedConsent.set(key, value)
outdatedConsent.set('legal_bundle_version', '00000000-0000-4000-8000-000000000009')
const legalConflict = await guardedFlow.props.action({}, outdatedConsent)
assert.equal(legalConflict.legalRefresh.contract.offerReference, 'private-offer')
assert.equal(legalConflict.legalRefresh.contract.legal.legal_bundle_version_id, lockedBundle)

const legalModule = { exports: {} }
const legalCalls = []
let legalRateAllowed = false
let legalRateSource = 'shared'
const legalModules = {
  '@/lib/website/orderConfirmation': { checkoutReview: () => ({ orderReview: null, methods: [] }) },
  'next/server': { NextResponse: Response },
  '@/lib/website/checkoutRateLimit': { checkoutRateLimitResponse },
  '@/lib/security/rateLimit': {
    clientIpFromHeaders: () => 'test',
    checkRateLimit: async () => {
      legalCalls.push('quota')
      return { allowed: legalRateAllowed, source: legalRateSource, resetAt: Date.now() - 1000 }
    },
  },
  '@/lib/ops/client': {
    getOpsClientStatus: () => ({ configured: true }),
    fetchOpsWebsiteLegalBundle: async reference => {
      legalCalls.push(reference)
      return { offer_reference: reference }
    },
  },
  '@/lib/website/publicDtos': { toBrowserLegalBundle: data => data },
}
const legalPath = 'app/api/checkout/legal-bundle/route.ts'
const legalCode = ts.transpileModule(read(legalPath), {
  fileName: legalPath,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
runInNewContext(legalCode, {
  require: name => legalModules[name],
  module: legalModule,
  exports: legalModule.exports,
  URL,
  crypto: { randomUUID },
})
const legalRequest = query => legalModule.exports.GET(new Request(`https://example.test/legal-bundle${query}`))
for (const query of ['', '?offer_reference=%20', '?offer_reference=first&offer_reference=second', `?offer_reference=${'a'.repeat(181)}`]) {
  const response = await legalRequest(query)
  assert.equal(response.status, 400)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
}
assert.deepEqual(legalCalls, [])
const legalQuota = await legalRequest('?offer_reference=valid')
assert.equal(legalQuota.status, 429)
assert.deepEqual(await legalQuota.json(), { error: { code: 'rate_limited' } })
assert.deepEqual(legalCalls, ['quota'])

legalRateSource = 'unavailable'
const legalUnavailable = await legalRequest('?offer_reference=valid')
assert.equal(legalUnavailable.status, 503, 'legal bundle must report limiter unavailability separately from customer quota')
assert.deepEqual(await legalUnavailable.json(), { error: { code: 'rate_limit_unavailable' } })
assert.equal(legalUnavailable.headers.get('Retry-After'), '1')
assert.equal(legalUnavailable.headers.get('Cache-Control'), 'private, no-store')
assert.equal(legalQuota.headers.get('Retry-After'), '1')
assert.equal(legalQuota.headers.get('Cache-Control'), 'private, no-store')
assert.deepEqual(legalCalls, ['quota', 'quota'])

legalRateAllowed = true
const legalResponse = await legalRequest('?offer_reference=%20valid%20')
assert.equal(legalResponse.status, 200)
assert.deepEqual(await legalResponse.json(), { data: { offer_reference: 'valid', orderReview: null, methods: [] } })
assert.deepEqual(legalCalls, ['quota', 'quota', 'quota', 'valid'])
