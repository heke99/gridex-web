import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { renderToPipeableStream, renderToStaticMarkup } from 'react-dom/server'
import { PassThrough } from 'node:stream'
import MinaSidor from '../app/mina-sidor/page.tsx'
import ProfilePage from '../app/dashboard/profile/page.tsx'
import Dashboard from '../app/dashboard/page.tsx'
import Documents from '../app/dashboard/documents/page.tsx'
import Approvals from '../app/dashboard/approvals/page.tsx'
import Inbox from '../app/dashboard/notifications/page.tsx'
import { GET as listNotifications } from '../app/api/web/customer/notifications/route.ts'
import { GET as openDocument } from '../app/api/web/customer/documents/[reference]/open/route.ts'
import { GET as openInvoiceDocument } from '../app/api/web/customer/invoices/[id]/documents/[documentRef]/route.ts'
import Contracts from '../app/dashboard/contracts/page.tsx'
import ContractPriceEvidence from '../app/dashboard/contracts/prisunderlag/page.tsx'
import ContractPricing from '../components/customer/ContractPricing.tsx'
import OverviewCards from '../components/dashboard/OverviewCards.tsx'
import { getCustomerPortalOverview, markCustomerNotificationsRead } from '../lib/customerPortal/service.ts'
import { normalizePortalBundle } from '../lib/ops/client/portal.ts'
import { customerContractProjection } from '../lib/customerPortal/contractProjection.ts'
import { NextRequest } from 'next/server'
import { proxy } from '../proxy.ts'
import { OpsError } from '../lib/ops/errors.ts'

process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = 'https://files.example.test'
let state

function renderWithAsyncSections(element) {
  return new Promise((resolve, reject) => {
    const stream = new PassThrough()
    stream.setEncoding('utf8')
    let html = ''
    stream.on('data', chunk => { html += chunk })
    stream.on('end', () => resolve(html))
    stream.on('error', reject)
    const rendering = renderToPipeableStream(element, { onAllReady: () => rendering.pipe(stream), onError: reject })
  })
}
beforeEach(() => {
  const user = { id: '11111111-1111-4111-8111-111111111111', email: 'customer@example.invalid', email_confirmed_at: '2026-10-20T10:00:00Z', user_metadata: {} }
  state = {
    user,
    contract: { contract_reference: 'contract_synthetic_customer', contract_name: 'Syntetiskt kundavtal', contract_number: 'TEST-001', contract_type: 'fixed', status: 'signed', start_date: '2026-11-01', monthly_fee_sek: 49, invoice_fee_sek: 0, fixed_price_ore_per_kwh: 86.25, markup_ore_per_kwh: 0, price_area: 'SE2', energy_direction: 'consumption' },
    invoices: [], noContract: false, unavailable: false, identities: [],
    client: { auth: { getUser: async () => ({ data: { user: state.user } }) }, from: () => ({ select() { return this }, eq() { return this }, order() { return this }, limit() { return this }, maybeSingle: async () => ({ data: null }) }) },
    bundle: async (identity, view) => {
      state.bundleView = view
      state.identities.push(identity)
      if (state.unavailable) throw Error('Synthetic OPS outage')
      return {
        profile: { display_name: 'Syntetisk kund', customer_number: state.noContract ? null : 'KTEST001', ...state.opsProfile },
        contracts: state.noContract ? [] : (state.contracts ?? [state.contract]),
        sites: state.sites ?? [], invoices: state.invoices, documents: state.documents ?? [],
        legalAcceptances: state.legalAcceptances ?? [], powersOfAttorney: state.powersOfAttorney ?? [],
        customerStatus: state.customerStatus ?? null, dataQuality: null, switchStatus: state.switchStatus ?? null,
        meteringValues: [], events: [], notifications: state.notifications ?? [], bundleStatus: state.bundleStatus,
      }
    },
    queue: table => ({
      select(columns) { assert.equal(columns, 'status'); return this },
      eq(column, userId) {
        assert.equal(table, 'auth_profile_sync_jobs')
        assert.equal(column, 'user_id')
        assert.equal(userId, state.user.id)
        return this
      },
      or(filter) {
        assert.equal(table, 'portal_onboarding_jobs')
        assert.equal(filter, `auth_user_id.eq.${state.user.id},invitation_auth_user_id.eq.${state.user.id}`)
        return this
      },
      in(column, statuses) {
        assert.equal(column, 'status')
        assert.deepEqual(statuses, ['manual_review', 'pending', 'processing', 'retryable_failure'])
        return this
      },
      order(column, options) {
        assert.equal(column, 'status')
        assert.equal(options.ascending, true)
        return this
      },
      limit: async count => {
        assert.equal(count, 1)
        const rows = state.statuses?.[table] ?? []
        return rows === 'error'
          ? { error: new Error('Synthetic status read failure') }
          : { data: rows.toSorted().slice(0, count).map(status => ({ status })) }
      },
    }),
    resource: async (_identity, resource) => {
      const keys = { documents: 'documents', 'legal-acceptances': 'legalAcceptances', 'powers-of-attorney': 'powersOfAttorney' }
      assert.ok(keys[resource], 'Unexpected resource request')
      return { data: state[keys[resource]] ?? [] }
    },
    support: async identity => { state.identities.push(identity); return { data: [] } },
  }
  globalThis.__customerJourney = state
})

for (const [name, page] of [['Mina sidor', MinaSidor], ['Översikt', Dashboard], ['Mina avtal', Contracts]]) {
  test(`${name}: actual OPS mapping reaches the page with original prices, zero fees and area`, async () => {
    const html = renderToStaticMarkup(await page({}))
    for (const value of ['Dina avtalspriser', '86,25', 'öre/kWh', '49 kr/mån', '0 kr/faktura', 'SE2']) assert.ok(html.includes(value), value)
    assert.ok(state.identities.every(identity => identity.userId === state.user.id))
    assert.equal(state.identities.length, 1, 'contract summaries do not fetch support history')
    assert.equal(html.includes('inkl. moms'), false, 'the portal contract does not establish a VAT basis')
  })
}

test('Mina sidor shows an active agreement without inventing a supplier switch', async () => {
  state.contract.status = 'active'
  state.customerStatus = { code: 'active_customer', label: 'Kundkontot är aktivt' }
  state.sites = [{ facility_reference: 'facility_existing', facility_id: 'CURRENT-SITE', status: 'facility_verified' }]
  for (const [direction, switchStatus] of [
    ['production', null],
    ['consumption', {}],
    ['consumption', { status: 'not_created' }],
    ['consumption', { status: 'active' }],
  ]) {
    state.contract.energy_direction = direction
    state.switchStatus = switchStatus
    const html = renderToStaticMarkup(await MinaSidor({}))
    assert.match(html, /Avtalsstatus<[^>]+><[^>]+>Aktivt/)
    assert.match(html, /Kundkontot är aktivt/)
    assert.doesNotMatch(html, /Status för mitt byte|Nästa steg:/)
  }
  state.contracts = [
    { ...state.contract, contract_reference: 'contract_product_change', contract_name: 'Ny elprodukt', facility_reference: 'facility_existing' },
    { ...state.contract, facility_reference: 'facility_existing' },
  ]
  state.switchStatus = null
  const productChange = renderToStaticMarkup(await MinaSidor({}))
  assert.match(productChange, /Ny elprodukt/)
  assert.doesNotMatch(productChange, /Status för mitt byte|Nästa steg:/)
})

test('Mina sidor renders only dates and facility data from the verified supplier switch record', async () => {
  state.contracts = [
    { ...state.contract, contract_reference: 'contract_other', facility_reference: 'facility_other', confirmed_start_date: '2026-11-12' },
    { ...state.contract, contract_reference: 'contract_switch', facility_reference: 'facility_switch', confirmed_start_date: '2026-11-15' },
  ]
  state.sites = [
    { facility_reference: 'facility_switch', facility_id: 'SWITCH-SITE', metering_point_id: 'SWITCH-METER' },
    { facility_reference: 'facility_other', facility_id: 'OTHER-SITE', metering_point_id: 'OTHER-METER' },
  ]
  state.switchStatus = {
    switch_reference: 'switch_verified', status: 'accepted', requested_start_date: '2026-12-01',
  }
  const renderSwitch = async () => {
    const html = renderToStaticMarkup(await MinaSidor({}))
    assert.match(html, /Mitt elavtal/)
    const card = html.match(/Status för mitt byte<\/h2>(.*?)<\/section>/)?.[1]
    assert.ok(card)
    return card
  }
  const accepted = await renderSwitch()
  assert.match(accepted, /Bytet är godkänt, inväntar leveransstart/)
  assert.match(accepted, /Anläggnings-ID: <span[^>]*>Okänt</)
  assert.match(accepted, /Bekräftat startdatum: <span[^>]*>—</)
  assert.doesNotMatch(accepted, /SWITCH-SITE|OTHER-SITE|Faktiskt startdatum|Leverantörsbytet är klart/)

  Object.assign(state.switchStatus, {
    status: 'completed', contract_reference: 'contract_switch', facility_reference: 'facility_switch',
    facility_id: 'SWITCH-SITE', metering_point_id: 'SWITCH-METER',
    confirmed_start_date: '2026-12-09', actual_start_date: '2026-12-10',
  })
  const completed = await renderSwitch()
  assert.match(completed, /Leverantörsbytet är klart/)
  assert.match(completed, /SWITCH-SITE.*SWITCH-METER/)
  assert.match(completed, /Önskat startdatum: <span[^>]*>2026-12-01</)
  assert.match(completed, /Bekräftat startdatum: <span[^>]*>2026-12-09</)
  assert.match(completed, /Faktiskt startdatum: <span[^>]*>2026-12-10</)
  assert.doesNotMatch(completed, /OTHER-SITE|OTHER-METER|2026-11-/)
})

test('a linked agreement uses only the requested canonical reference in the verified customer overview', async () => {
  state.contracts = [state.contract, { ...state.contract, contract_reference: 'contract_other', contract_name: 'Ett annat kundavtal' }]
  const render = contract => Contracts({ searchParams: Promise.resolve({ contract }) }).then(renderToStaticMarkup)
  const selected = await render(state.contract.contract_reference)
  assert.match(selected, /Syntetiskt kundavtal/)
  assert.doesNotMatch(selected, /Ett annat kundavtal/)
  for (const requested of ['contract_wrong_customer', ['contract_other', state.contract.contract_reference]]) {
    const unavailable = await render(requested)
    assert.match(unavailable, /Avtalet kunde inte öppnas/)
    assert.doesNotMatch(unavailable, /Syntetiskt kundavtal|Ett annat kundavtal/)
  }
  assert.ok(state.identities.every(identity => identity.userId === state.user.id))
})

test('verified current and upcoming prices stay with their own site and direction in either source order', async () => {
  state.sites = [{ facility_reference: 'site_second', address: { street: 'Andra gatan 2' } }, { facility_reference: 'site_first', address: { street: 'Första gatan 1' } }]
  const active = { ...state.contract, facility_reference: 'site_first', status: 'active', contract_name: 'Gällande förbrukningsavtal' }
  const upcoming = { ...active, contract_reference: 'contract_upcoming', contract_name: 'Kommande elavtal', status: 'signed', requested_start_date: '2099-12-01', confirmed_start_date: '2099-12-09', fixed_price_ore_per_kwh: 120 }
  const production = { ...active, contract_reference: 'contract_production', contract_name: 'Gällande produktionsavtal', facility_reference: 'site_second', energy_direction: 'production', fixed_price_ore_per_kwh: 45 }
  const ended = { ...active, contract_reference: 'contract_ended', contract_name: 'Historiskt pris', status: 'terminated' }
  for (const rows of [[upcoming, active, production, ended], [ended, production, active, upcoming]]) {
    state.contracts = rows
    for (const page of [MinaSidor, Dashboard]) {
      const html = renderToStaticMarkup(await page({}))
      const article = name => html.match(new RegExp(`<article[^>]*><h4[^>]*>${name}</h4>.*?</article>`))?.[0]
      assert.ok(html.indexOf('Gällande avtal') < html.indexOf('Kommande avtal'))
      assert.match(article('Gällande förbrukningsavtal'), /Första gatan 1.*86,25 öre\/kWh/)
      assert.match(article('Gällande produktionsavtal'), /Andra gatan 2.*Produktion.*45 öre\/kWh/)
      assert.match(article('Kommande elavtal'), /Första gatan 1.*Önskat startdatum.*2099-12-01.*Bekräftat startdatum.*2099-12-09.*120 öre\/kWh/)
      assert.doesNotMatch(html, /Historiskt pris/)
    }
  }
  state.contracts = [active, { ...active, contract_reference: 'contract_conflicting' }]
  const ambiguous = renderToStaticMarkup(await MinaSidor({}))
  assert.match(ambiguous, /Avtal som behöver bekräftas/)
  assert.doesNotMatch(ambiguous, /Gällande avtal/)
})

test('the contract projection changes only with confirmed effective dates and the Swedish calendar', () => {
  const contract = { status: 'signed', start_date: '2026-12-01', requested_start_date: '2026-12-01', confirmed_start_date: '2026-12-09' }
  const before = new Date('2026-12-08T22:59:59Z')
  const midnight = new Date('2026-12-08T23:00:00Z')
  assert.equal(customerContractProjection(contract, before).lifecycle, 'upcoming')
  assert.equal(customerContractProjection(contract, midnight).lifecycle, 'unconfirmed')
  assert.equal(customerContractProjection({ ...contract, status: 'active', actual_start_date: '2026-12-09' }, midnight).lifecycle, 'current')
  assert.equal(customerContractProjection({ ...contract, status: 'active', confirmed_start_date: '2026-12-10' }, midnight).lifecycle, 'unconfirmed')
  assert.equal(customerContractProjection({ ...contract, status: 'terminated' }, midnight).lifecycle, 'ended')
})

test('each contract page keeps the signup action hidden when contract data is unavailable', async () => {
  state.bundleStatus = { partial: true, unavailableSections: ['contracts'] }
  for (const page of [MinaSidor, Dashboard, Contracts]) {
    const html = renderToStaticMarkup(await page({}))
    assert.match(html, /Avtal kunde inte hämtas just nu/)
    assert.doesNotMatch(html, /Teckna ett elavtal|Syntetiskt kundavtal/)
  }
  state.bundleStatus = undefined
  state.noContract = true
  for (const page of [MinaSidor, Dashboard, Contracts]) assert.match(renderToStaticMarkup(await page({})), /Teckna ett elavtal/)
})

test('web contracts and events accept a bounded page size and continue past empty pages', async () => {
  const { customerResourceResponseForPage } = await import('../lib/customerPortal/resourceRoute.ts')
  for (const resource of ['contracts', 'events']) {
    const calls = []
    state.resource = async (_identity, name, _id, query) => {
      assert.equal(name, resource)
      calls.push(query.toString())
      return { data: [], page: query.has('cursor') ? { has_more: false, next_cursor: null } : { has_more: true, next_cursor: 'older' } }
    }
    const get = query => customerResourceResponseForPage(new Request('https://gridex.invalid/?' + query), resource)
    assert.equal((await get('limit=101')).status, 400)
    assert.equal((await get('cursor=a&cursor=b')).status, 400)
    assert.deepEqual((await (await get('limit=100')).json()).page, { hasMore: true, nextCursor: 'older' })
    assert.deepEqual((await (await get('limit=100&cursor=older')).json()).page, { hasMore: false, nextCursor: null })
    assert.deepEqual(calls, ['limit=100', 'limit=100&cursor=older'])
  }
})

test('unlinked documents stay out of the contract view with a route to the full list', async () => {
  delete state.contract.facility_reference
  state.resource = async () => ({ data: [{ document_reference: 'document_unlinked', title: 'Unlinked document', version: '1' }] })
  const card = renderToStaticMarkup(await Contracts({}))
  assert.match(card, /Kopplingen till en anläggning saknas/)
  const history = renderToStaticMarkup(await Documents({ searchParams: Promise.resolve({ contract: state.contract.contract_reference }) }))
  assert.match(history, /saknas uppgift om vilket avtal/)
  assert.match(history, /href="\/dashboard\/documents"/)
  assert.doesNotMatch(history, /Inga dokument för avtalet|Unlinked document/)
})

test('agreement documents match the owned contract and each approved document version', async t => {
  const previous = process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS
  t.after(() => {
    if (previous === undefined) delete process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS
    else process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = previous
  })
  process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = 'https://files.example.test'
  const reference = state.contract.contract_reference
  const base = { document_reference: 'document_synthetic_version', status: 'published', secure_url: 'https://files.example.test/current' }
  state.contract.status = 'terminated'
  const card = renderToStaticMarkup(await Contracts({}))
  assert.match(card, /\/dashboard\/documents\?contract=contract_synthetic_customer/)
  state.resource = async (_identity, resource, _id, query) => {
    assert.equal(resource, 'documents')
    assert.ok(query instanceof URLSearchParams)
    if (query.has('cursor')) return { data: [{ ...base, contract_reference: reference, title: 'Äldre underlag', version: '2' }] }
    return { data: [
      { ...base, contract_reference: reference, title: 'Nyare underlag', version: '3' },
      { ...base, document_reference: 'document_other', contract_reference: 'contract_other', title: 'Annat avtal', version: '2' },
    ], page: { has_more: true, next_cursor: 'second' } }
  }
  const render = contract => Documents({ searchParams: Promise.resolve({ contract }) }).then(renderToStaticMarkup)
  const history = await render(reference)
  assert.match(history, /Öppna version 2/)
  assert.match(history, /\/document_synthetic_version\/open\?version=2&amp;contract=contract_synthetic_customer/)
  assert.match(history, /Öppna version 3/)
  assert.doesNotMatch(history, /Annat avtal|files\.example/)
  assert.match(await render('contract_other'), /Avtalet kunde inte verifieras/)
  let documentContract = reference
  state.resource = async () => ({ data: [{ ...base, version: '2', contract_reference: documentContract }] })
  const open = () => openDocument(new Request(`https://gridex.invalid/api/web/customer/documents/${base.document_reference}/open?version=2&contract=${reference}`),
    { params: Promise.resolve({ reference: base.document_reference }) })
  assert.equal((await open()).headers.get('location'), base.secure_url)
  documentContract = 'contract_other'
  assert.equal((await open()).status, 404)
  state.resource = async () => ({ data: [] })
  assert.match(await render(reference), /Inga dokument för avtalet finns att visa/)
})

test('variable contract shows its fees and settlement wording without a fabricated fixed energy price', async () => {
  state.contract.contract_type = 'variable_monthly'
  state.contract.fixed_price_ore_per_kwh = null
  state.contract.markup_ore_per_kwh = 3.5
  const html = renderToStaticMarkup(await Contracts({}))
  assert.ok(html.includes('3,5 öre/kWh'))
  assert.ok(html.includes('faktureringsperioden enligt avtalet'))
  assert.equal(html.includes('Fast energipris'), false)
})

test('mixed contract distinguishes fixed and variable energy components', async () => {
  state.contract.contract_type = 'mixed'
  state.contract.variable_fee_ore_per_kwh = 2.5
  const html = renderToStaticMarkup(await Contracts({}))
  assert.match(html, /Fast del<\/dt><dd[^>]*>86,25 öre\/kWh/)
  assert.match(html, /Rörlig del<\/dt><dd[^>]*>Beräknas enligt avtalet/)
  assert.match(html, /Rörlig avgift<\/dt><dd[^>]*>2,5 öre\/kWh/)
  assert.doesNotMatch(html, /Fast energipris/)
})

test('signed-price history uses the contract and the immutable customer-owned price snapshot', async () => {
  const signature = 'a'.repeat(64)
  state.contract.signature_snapshot_sha256 = signature
  const snapshot = {
    pricing_snapshot_reference: 'saved-offer', pricing_snapshot_schema_version: 'v2', publication_revision: 82,
    start_date: '2026-12-09', priceArea: 'SE2', energy_direction: 'consumption',
    totalMonthlyCostSek: 400, totalMonthlyCostInclVatSek: 500,
    is_binding: true, settlement: { energy_price_locked_at_signup: true },
    specification: { canonicalLines: [{ name: 'Avtalad månadsavgift', amountExVat: 40, amountIncVat: 50 }] },
    consumption_profile: { address: 'SENSITIVE FIXTURE ADDRESS' },
  }
  const row = { user_id: state.user.id, submission_attempt_id: 'attempt-signer', signature_snapshot_sha256: signature, pricing_quote_snapshot: snapshot }
  let approvedOnboarding = false, archiveReads = 0
  state.priceHistory = table => {
    if (table === 'portal_onboarding_jobs') return { select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: approvedOnboarding ? { id: 'job' } : null }) }
    assert.equal(table, 'website_application_submissions')
    archiveReads++
    return { select() { return this }, eq(field, value) {
      assert.equal(value, field === 'status' ? 'accepted' : state.contract.contract_reference)
      return this
    }, limit: async () => ({ data: [row] }) }
  }
  const render = contract => ContractPriceEvidence({ searchParams: Promise.resolve({ contract }) }).then(renderToStaticMarkup)
  const current = renderToStaticMarkup(await Contracts({}))
  assert.match(current, /\/dashboard\/contracts\/prisunderlag\?contract=contract_synthetic_customer/)
  const history = await render(state.contract.contract_reference)
  assert.match(history, /Avtalad månadsavgift/)
  assert.match(history, /Underlag saved-offer · Version v2 · Katalogrevision 82/)
  assert.doesNotMatch(history, /SENSITIVE FIXTURE ADDRESS/)
  assert.match(await render('contract_other_customer'), /kunde inte verifieras/)
  assert.equal(archiveReads, 1, 'the archive never reads an unverified contract')
  row.user_id = 'different-tenant-user'
  assert.doesNotMatch(await render(state.contract.contract_reference), /saved-offer/)
  row.user_id = null
  approvedOnboarding = true
  assert.match(await render(state.contract.contract_reference), /saved-offer/)
  row.signature_snapshot_sha256 = 'b'.repeat(64)
  assert.doesNotMatch(await render(state.contract.contract_reference), /saved-offer/)
})

test('missing contract prices remain missing and negative recorded values are preserved', async () => {
  state.contract.monthly_fee_sek = null
  state.contract.markup_ore_per_kwh = -1.75
  const overview = await getCustomerPortalOverview()
  const html = renderToStaticMarkup(ContractPricing({ contract: overview.contracts[0] }))
  assert.ok(html.includes('Uppgift saknas'))
  assert.match(html, /[−-]1,75 öre\/kWh/)
  assert.equal(html.includes('0 kr/mån'), false)
})

test('empty account offers signup and existing-customer linking; privacy links use the request workflow', async () => {
  state.noContract = true
  const html = renderToStaticMarkup(await MinaSidor({}))
  for (const href of ['/teckna-avtal', '/aktivera-kundkonto', '/dashboard/privacy', '/dashboard/support']) assert.ok(html.includes(`href="${href}"`), href)
  assert.match(html, /href="\/dashboard\/privacy"[^>]*>[\s\S]*?Begär datautdrag/)
  assert.equal(html.includes('Dina avtalspriser'), false)
})

test('malformed OPS dates cannot crash either portal entry, and timestamps use Swedish calendar days', async () => {
  state.contract.start_date = 'not-a-date'
  state.invoices = [{ invoice_reference: 'invoice_synthetic', status: 'issued', issued_at: 'not-a-date' }]
  assert.ok(renderToStaticMarkup(await MinaSidor({})).includes('Mina sidor'))
  const overview = await getCustomerPortalOverview()
  assert.ok(renderToStaticMarkup(OverviewCards({ overview })).includes('Senaste fakturadatum: —'))
  state.invoices[0].issued_at = '2026-10-20T22:30:00Z'
  const fresh = await getCustomerPortalOverview()
  assert.ok(renderToStaticMarkup(OverviewCards({ overview: fresh })).includes('2026-10-21'))
})

test('expired session and unavailable OPS never become a successful empty customer portal', async () => {
  state.unavailable = true
  await assert.rejects(MinaSidor({}), /Synthetic OPS outage/)
  state.user = null
  await assert.rejects(MinaSidor({}), /REDIRECT:\/login/)
})

test('both web customer entry points show a binding conflict without displaying an empty account', async () => {
  state.bundle = async () => { throw new OpsError('Synthetic revoked binding', 409, { code: 'customer_portal_link_out_of_sync' }) }
  for (const page of [MinaSidor, Dashboard]) {
    const html = renderToStaticMarkup(await page({}))
    assert.match(html, /Kundkopplingen behöver kontrolleras av kundservice/)
    assert.doesNotMatch(html, /Teckna ett elavtal|Syntetiskt kundavtal/)
  }
})

test('the production proxy keeps the exact return path and never redirects a recoverable Auth outage to login', async t => {
  for (const [key, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: 'https://auth.example.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-key' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const destination = '/dashboard/support?contract=contract_second'
  const request = new NextRequest(`https://gridex.invalid${destination}`, { headers: { cookie: 'synthetic-session=valid' } })
  for (const status of [503, 429]) {
    state.proxyAuth = async ({ cookies }) => {
      assert.equal(cookies.get('synthetic-session'), 'valid')
      cookies.remove('synthetic-session', {})
      return { data: { user: null }, error: { status } }
    }
    const result = await proxy(request)
    assert.equal(result.status, 503)
    assert.equal(result.headers.get('location'), null)
    assert.equal(result.headers.get('set-cookie'), null)
    assert.equal(result.headers.get('cache-control'), 'private, no-store')
    assert.match(await result.text(), /Inloggningen kan inte verifieras just nu/)
  }
  state.proxyAuth = async () => ({ data: { user: state.user }, error: null })
  assert.equal((await proxy(request)).headers.get('x-middleware-next'), '1')
  state.proxyAuth = async () => ({ data: { user: null }, error: { status: 401 } })
  const login = new URL((await proxy(request)).headers.get('location'))
  assert.equal(login.pathname, '/login')
  assert.deepEqual([...login.searchParams], [['next', destination]])
})

test('Mina avtal distinguishes contract lifecycle statuses in the same view', async () => {
  const cases = [['signed', 'Signerat'], ['active', 'Aktivt'], ['terminated', 'Uppsagt'], ['cancelled', 'Avbrutet']]
  state.contracts = cases.map(([status]) => ({
    ...state.contract,
    contract_reference: `contract_${status}`,
    contract_name: `Avtal ${status}`,
    status,
  }))
  const html = renderToStaticMarkup(await Contracts({}))
  for (const [status, label] of cases) {
    assert.match(html, new RegExp(`Avtal ${status}</h2><p[^>]*>Status: <span[^>]*>${label}</span>`))
  }
})

test('Mina avtal displays recorded end date and a Swedish withdrawal deadline', async () => {
  const withoutDates = renderToStaticMarkup(await Contracts({}))
  assert.doesNotMatch(withoutDates, /Slutdatum|Ångerfrist/)
  state.contract.end_date = '2026-10-25'
  state.contract.withdrawal_deadline_at = '2026-10-24T22:30:00Z'
  const html = renderToStaticMarkup(await Contracts({}))
  assert.match(html, /Slutdatum<\/div><div[^>]*>2026-10-25<\/div>/)
  assert.match(html, /Ångerfrist<\/div><div[^>]*>2026-10-25<\/div>/)
})

test('Mina avtal shows the recorded variable fee independently of markup', async () => {
  state.contract.markup_ore_per_kwh = 3
  state.contract.variable_fee_ore_per_kwh = 7
  const html = renderToStaticMarkup(await Contracts({}))
  assert.match(html, /Påslag<\/dt><dd[^>]*>3 öre\/kWh/)
  assert.match(html, /Rörlig avgift<\/dt><dd[^>]*>7 öre\/kWh/)

  state.contract.markup_ore_per_kwh = null
  const feeOnly = renderToStaticMarkup(await Contracts({}))
  assert.match(feeOnly, /Påslag<\/dt><dd[^>]*>Uppgift saknas/)
  assert.match(feeOnly, /Rörlig avgift<\/dt><dd[^>]*>7 öre\/kWh/)
})

test('the two portal pages show the recorded power-of-attorney status and dates', async () => {
  for (const [status, label] of [['signed', 'Signerad'], ['revoked', 'Återkallad'], ['expired', 'Utgången']]) {
    state.powersOfAttorney = [{
      power_of_attorney_reference: 'power_of_attorney_synthetic',
      status,
      signed_at: '2026-12-12',
      valid_to: '2027-03-14',
      revoked_at: status === 'revoked' ? '2027-01-01' : null,
    }]
    for (const page of [MinaSidor, Approvals]) {
      const html = renderToStaticMarkup(await page({}))
      assert.match(html, new RegExp(`>${page === MinaSidor ? 'Status: ' : ''}${label}<`))
      assert.match(html, /Giltig till:? 2027-03-14/)
      if (status === 'revoked') assert.match(html, /Återkallad:? 2027-01-01/)
    }
  }
})

test('Mina sidor displays each signed power-of-attorney purpose and labels the legacy scope', async () => {
  const poa = {
    power_of_attorney_reference: 'power_of_attorney_fixture',
    status: 'signed',
    scope: 'supplier_switch',
    scopes: ['supplier_switch', 'facility_information_lookup'],
  }
  state.powersOfAttorney = [poa]
  assert.match(renderToStaticMarkup(await MinaSidor({})), /Omfattning: Leverantörsbyte, Inhämtning av anläggningsuppgifter/)
  delete poa.scopes
  assert.match(renderToStaticMarkup(await MinaSidor({})), /Omfattning: Leverantörsbyte</)
})

test('published documents show availability of the file separately from publication', async () => {
  state.documents = [
    { document_reference: 'document_missing', title: 'Utan fillänk', status: 'published' },
    { document_reference: 'document_ready', title: 'Med fillänk', status: 'published', secure_url: 'https://files.example.test/ready.pdf' },
  ]
  const html = renderToStaticMarkup(await Documents({ searchParams: Promise.resolve({}) }))
  assert.equal((html.match(/Öppna dokument/g) ?? []).length, 2)
  assert.match(html, /href="\/api\/web\/customer\/documents\/document_missing\/open"/)
  assert.match(html, /href="\/api\/web\/customer\/documents\/document_ready\/open"/)
  assert.doesNotMatch(html, /files\.example\.test/)
})

test('opening a document or invoice attachment uses the verified customer and checks the requested reference and version', async () => {
  const { invoiceId, documentId } = await import('./mobile-detail-fixtures.mjs')
  const previous = process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS
  process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = 'https://files.example.test'
  const calls = []
  let url = 'https://files.example.test/current.pdf?signature=synthetic'
  state.resource = async (identity, resource, reference, query) => {
    calls.push([identity.userId, resource, reference, query.get('document_reference')])
    const doc = { document_reference: documentId, status: 'published', version: 'v1', secure_url: url }
    return resource === 'documents' ? { data: [doc] } : { data: { invoice: { invoice_reference: invoiceId }, documents: [doc] } }
  }
  try {
    const request = version => new Request(`https://gridex.invalid/api/web/customer/documents/${documentId}/open?version=${version}`)
    const result = await openDocument(request('v1'), { params: Promise.resolve({ reference: documentId }) })
    assert.equal(result.status, 302)
    assert.equal(result.headers.get('location'), url)
    assert.equal(result.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(calls[0], [state.user.id, 'documents', undefined, null])
    assert.equal((await openDocument(request('v2'), { params: Promise.resolve({ reference: documentId }) })).headers.get('location'), null)

    const pdf = () => openInvoiceDocument(new Request('https://gridex.invalid/api/web/customer/invoices'), { params: Promise.resolve({ id: invoiceId, documentRef: documentId }) })
    assert.equal((await pdf()).headers.get('location'), url)
    assert.deepEqual(calls[2], [state.user.id, 'invoices', invoiceId, documentId])
    url = 'https://files.example.test.evil.invalid/foreign.pdf'
    assert.equal((await pdf()).headers.get('location'), null)
    assert.equal((await openDocument(request('v1'), { params: Promise.resolve({ reference: documentId }) })).headers.get('location'), null)
  } finally {
    if (previous === undefined) delete process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS
    else process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = previous
  }
})

test('approvals only link to the referenced document at the accepted version', async () => {
  state.legalAcceptances = [{
    acceptance_reference: 'acceptance_fixture', type: 'terms',
    document_reference: 'document_accepted', document_version: 'v1',
  }]
  state.documents = [
    { document_reference: 'document_accepted', version: 'v1', status: 'published', secure_url: 'https://files.example.test/accepted.pdf' },
    { document_reference: 'document_other', version: 'v1', status: 'published', secure_url: 'https://files.example.test/other.pdf' },
  ]
  const available = renderToStaticMarkup(await Approvals())
  assert.match(available, /Dokumentreferens document_accepted/)
  assert.match(available, /href="\/api\/web\/customer\/documents\/document_accepted\/open\?version=v1"/)
  assert.doesNotMatch(available, /document_other\/open|files\.example\.test/)
  state.documents[0].version = 'v2'
  const unavailable = renderToStaticMarkup(await Approvals())
  assert.match(unavailable, /Begär en kopia från kundtjänst/)
  assert.doesNotMatch(unavailable, /Öppna godkänt dokument|accepted\.pdf/)

  delete state.legalAcceptances[0].document_version
  const unversioned = renderToStaticMarkup(await Approvals())
  assert.match(unversioned, /Begär en kopia från kundtjänst/)
  assert.doesNotMatch(unversioned, /Öppna godkänt dokument/)

  state.legalAcceptances[0].document_reference = 'legal_document_fixture'
  const legalReferenceOnly = renderToStaticMarkup(await Approvals())
  assert.match(legalReferenceOnly, /Dokumentreferens legal_document_fixture/)
  assert.match(legalReferenceOnly, /Begär en kopia från kundtjänst/)
  assert.doesNotMatch(legalReferenceOnly, /Öppna godkänt dokument/)
})

test('historical document opening uses the same customer and reference on all three pages', async () => {
  const previous = process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS
  process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = 'https://files.example.test'
  const reference = 'document_archived'
  const visited = []
  const url = 'https://files.example.test/accepted-old.pdf'
  state.resource = async (identity, resource, id, query) => {
    assert.equal(identity.userId, state.user.id)
    assert.equal(resource, 'documents')
    assert.equal(id, undefined)
    assert.ok([...query.keys()].every(key => key === 'cursor'))
    const cursor = query.get('cursor')
    visited.push(cursor)
    if (cursor === null) return { data: [{ document_reference: reference, version: 'v3', secure_url: 'https://files.example.test/new.pdf', status: 'published' }],
      page: { documents: { has_more: true, next_cursor: 'second' } } }
    if (cursor === 'second') return { data: [], page: { documents: { has_more: true, next_cursor: 'third' } } }
    return { data: [{ document_reference: reference, version: 'v1', secure_url: url, status: 'published' }],
      page: { documents: { has_more: false, next_cursor: null } } }
  }
  try {
    const open = version => openDocument(new Request(`https://gridex.invalid/api/web/customer/documents/${reference}/open?version=${version}`), { params: Promise.resolve({ reference }) })
    const old = await open('v1')
    assert.equal(old.status, 302)
    assert.equal(old.headers.get('location'), url)
    assert.deepEqual(visited, [null, 'second', 'third'])
    const missing = await open('v2')
    assert.equal(missing.headers.get('location'), null)
  } finally {
    if (previous === undefined) delete process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS
    else process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS = previous
  }
})

test('Mina avtal requests only its bundle projection and skips support entirely', async () => {
  let supportCalls = 0
  state.support = async () => { supportCalls++; throw Error('Support unavailable') }
  const html = renderToStaticMarkup(await Contracts({}))
  assert.match(html, /Syntetiskt kundavtal/)
  assert.equal(state.bundleView, 'contracts')
  assert.equal(supportCalls, 0)
  await getCustomerPortalOverview()
  assert.equal(supportCalls, 1)
  assert.equal(state.bundleView, undefined)
})

test('Mina sidor verifies Auth once per request and keeps sequential customer identities separate', async () => {
  let authCalls = 0
  state.client.auth.getUser = async () => {
    authCalls++
    return { data: { user: state.user } }
  }
  const firstId = state.user.id
  await MinaSidor({})
  assert.equal(authCalls, 1)
  assert.deepEqual(state.identities.map(identity => identity.userId), [firstId])

  const secondId = '22222222-2222-4222-8222-222222222222'
  state.user = { ...state.user, id: secondId, email: 'second@example.invalid' }
  state.identities = []
  await MinaSidor({})
  assert.equal(authCalls, 2)
  assert.deepEqual(state.identities.map(identity => identity.userId), [secondId])

  state.user = null
  state.identities = []
  await assert.rejects(MinaSidor({}), /REDIRECT:\/login/)
  assert.equal(authCalls, 3)
  assert.deepEqual(state.identities, [])
})

test('approval histories follow independent cursors and preserve verified rows on partial reads', async () => {
  state.resource = async (_identity, resource, _id, query) => {
    if (resource === 'documents') return { data: [] }
    if (!query.has('cursor')) return { data: [], page: { has_more: true, next_cursor: resource } }
    assert.equal(query.get('cursor'), resource)
    if (resource === 'legal-acceptances') return { data: [{ acceptance_reference: 'second', title: 'Äldre villkor' }], page: { has_more: false, next_cursor: null } }
    return { data: [{ power_of_attorney_reference: 'power', title: 'Äldre fullmakt' }], page: { has_more: true, next_cursor: resource } }
  }
  const html = renderToStaticMarkup(await Approvals())
  assert.match(html, /Äldre villkor/)
  assert.match(html, /Äldre fullmakt/)
  assert.match(html, /Alla fullmakter kunde inte hämtas/)
  assert.doesNotMatch(html, /Alla godkännanden kunde inte hämtas/)
})

test('approvals reads only three relevant sections in parallel under one verified customer identity', async () => {
  let authReads = 0
  let profileReads = 0
  const calls = []
  const originalAuth = state.client.auth.getUser
  const originalFrom = state.client.from
  state.client.auth.getUser = async () => { authReads++; return originalAuth() }
  state.client.from = table => {
    if (table === 'customer_profiles') profileReads++
    return originalFrom(table)
  }
  state.bundle = () => { throw Error('Bundle must not be read even for customers with many metering values') }
  state.support = () => { throw Error('Support cases must not be read') }
  let release
  const gate = new Promise(resolve => { release = resolve })
  let sectionsStarted
  const started = new Promise(resolve => { sectionsStarted = resolve })
  state.resource = async (identity, resource, id, query) => {
    calls.push({ identity, resource, id, limit: query.get('limit'), cursor: query.get('cursor') })
    if (calls.length === 3) sectionsStarted()
    await gate
    if (resource === 'legal-acceptances') return { data: [{ acceptance_reference: 'acceptance_paged', document_reference: 'document_paged', document_version: 'v1' }] }
    if (resource === 'documents' && !query.has('cursor')) return { data: [], page: { has_more: true, next_cursor: 'next-documents' } }
    if (resource === 'documents' && query.get('cursor') === 'next-documents') return { data: [], page: { has_more: true, next_cursor: 'third-documents' } }
    if (resource === 'documents') return { data: [{ document_reference: 'document_paged', version: 'v1', status: 'published', secure_url: 'https://files.example.test/paged.pdf' }] }
    return { data: [] }
  }
  const page = Approvals()
  await started
  assert.deepEqual(calls.map(call => call.resource), ['legal-acceptances', 'powers-of-attorney', 'documents'])
  assert.equal(authReads, 1)
  assert.equal(profileReads, 1)
  release()
  const html = renderToStaticMarkup(await page)
  assert.match(html, /\/api\/web\/customer\/documents\/document_paged\/open\?version=v1/)
  assert.equal(calls.length, 5)
  assert.equal(calls[3].cursor, 'next-documents')
  assert.equal(calls[4].cursor, 'third-documents')
  assert.ok(calls.every(call => call.identity === calls[0].identity && call.identity.userId === state.user.id && call.limit === '100'))
})

test('approval opens the verified older OPS version and rejects untrusted link paths', async () => {
  const path = '/legal/test-company/general-consumer-terms/00000000-0000-4000-8000-000000000012'
  state.legalAcceptances = [
    { acceptance_reference: 'acceptance_old', document_reference: 'legal_document_old', document_version: 'v1', verified_document_path: path },
    { acceptance_reference: 'acceptance_unverified', document_reference: 'legal_document_unverified', document_version: 'v2', verified_document_path: '//foreign.example/legal' },
  ]
  const html = renderToStaticMarkup(await Approvals())
  assert.match(html, new RegExp(`href="https://[^/" ]+${path}"`))
  assert.doesNotMatch(html, /href="[^"]*foreign\.example/)
  assert.match(html, /Begär en kopia från kundtjänst/)
})

test('Mina sidor distinguishes empty queues, pending retries, manual review and unavailable reads', async () => {
  state.noContract = true
  for (const [statuses, expected] of [
    [{}, 'Koppla ditt kundkonto'],
    [{ auth_profile_sync_jobs: ['retryable_failure'] }, 'Systemet försöker automatiskt igen'],
    [{ portal_onboarding_jobs: [...Array(5000).fill('pending'), 'manual_review'] }, 'behöver granskas av kundservice'],
    [{ auth_profile_sync_jobs: 'error' }, 'Kopplingens status kan inte visas just nu'],
  ]) {
    state.statuses = statuses
    const html = await renderWithAsyncSections(await MinaSidor({}))
    assert.ok(html.includes(expected))
    if (expected !== 'Systemet försöker automatiskt igen') assert.doesNotMatch(html, /Systemet försöker automatiskt igen/)
  }
})

test('Mina sidor shows the linking outcome and confirms access from OPS only', async () => {
  const render = async portal_link => renderToStaticMarkup(await MinaSidor({ searchParams: Promise.resolve({ portal_link }) }))
  const success = /Din kundåtkomst är verifierad/
  assert.match(await render('completed'), success)
  assert.doesNotMatch(await render(['completed', 'invalid']), success)
  const invalid = await render('invalid')
  assert.match(invalid, /Kopplingslänken kunde inte verifieras/)
  assert.match(invalid, /href="\/aktivera-kundkonto"/)
  const review = await render('review')
  assert.match(review, /Kopplingsförsöket behöver granskas/)
  assert.match(review, /href="\/kundservice"/)
  assert.match(await render('pending'), /Kopplingen är ännu inte bekräftad/)

  state.noContract = true
  state.client.from = () => ({
    select() { return this }, eq() { return this },
    maybeSingle: async () => ({ data: { user_id: state.user.id, customer_number: 'LOCAL-ONLY' } }),
  })
  assert.match(await render('completed'), /Kundåtkomsten kunde inte bekräftas/)
  assert.doesNotMatch(await render('completed'), success)
  state.unavailable = true
  const outage = await render('completed')
  assert.match(outage, /Kunduppgifterna kan inte hämtas just nu/)
  assert.doesNotMatch(outage, success)
  assert.match(await render('invalid'), /Kopplingslänken kunde inte verifieras/)
  state.user = null
  await assert.rejects(() => render('completed'), /REDIRECT:\/login/)
})

test('an existing customer sees separate login and OPS contact addresses without onboarding jobs', async () => {
  state.user = { ...state.user, email: 'new-login@example.invalid' }
  state.opsProfile = { email: 'existing-contact@example.invalid' }
  state.statuses = {}
  const html = renderToStaticMarkup(await MinaSidor({}))
  assert.match(html, /E-post för inloggning<[^>]+><[^>]+>new-login@example\.invalid/)
  assert.match(html, /Kontaktadress i kundsystemet<[^>]+><[^>]+>existing-contact@example\.invalid/)
  assert.doesNotMatch(html, /Kopplingen till alla uppgifter/)
})

test('profile reload reads canonical name, phone and language after a failed local projection', async () => {
  state.client.from = () => ({
    select() { return this }, eq() { return this },
    maybeSingle: async () => ({ data: { user_id: state.user.id, first_name: 'Tidigare', phone: '0700000000', language_code: 'sv' } }),
  })
  state.resource = async (identity, resource) => {
    assert.equal(identity.userId, state.user.id)
    assert.equal(resource, 'me')
    return { data: { first_name: 'Sparat', phone: '+46701234567', language_code: 'en' } }
  }
  const html = renderToStaticMarkup(await ProfilePage({ searchParams: Promise.resolve({ status: 'profile-local-sync-failed' }) }))
  assert.match(html, /value="Sparat"/)
  assert.match(html, /value="\+46701234567"/)
  assert.match(html, /<option[^>]*value="en"[^>]*selected/)
  assert.match(html, /Ändringen sparades i kundsystemet/)
  assert.doesNotMatch(html, /value="Tidigare"/)
  state.profileProjectionPending = true
  const reopened = renderToStaticMarkup(await ProfilePage({}))
  assert.match(reopened, /Ändringen sparades i kundsystemet/)
})

test('Mina sidor uses updated personal names even while the stored OPS display name is stale', async () => {
  state.opsProfile = {
    customer_type: 'private',
    first_name: 'Uppdaterat',
    last_name: 'Namn',
    display_name: 'Gammalt Namn',
  }
  const personal = renderToStaticMarkup(await MinaSidor({}))
  assert.match(personal, /Uppdaterat Namn/)
  assert.doesNotMatch(personal, /Gammalt Namn/)

  state.opsProfile = { ...state.opsProfile, customer_type: 'business', company_name: 'Syntetiskt Företag AB', display_name: 'Affärsnamn' }
  const overview = await getCustomerPortalOverview()
  assert.equal(overview.profile.company_name, 'Syntetiskt Företag AB')
  assert.equal(overview.profile.full_name, 'Affärsnamn')
})

test('document list failures preserve the fullmakt section and show a retry instead of an empty list', async () => {
  state.resource = async () => { throw new Error('Synthetic document query outage') }
  state.archiveText = 'Verifierat fullmaktsarkiv'
  const cursor = 'opaque-archive-cursor'
  const html = renderToStaticMarkup(await Documents({ searchParams: Promise.resolve({ poa_cursor: cursor }) }))
  assert.match(html, /Verifierat fullmaktsarkiv/)
  assert.match(html, /Dokumenten kunde inte hämtas just nu/)
  assert.match(html, /href="\/dashboard\/documents\?poa_cursor=opaque-archive-cursor"/)
  assert.doesNotMatch(html, /Inga dokument finns/)
  assert.equal(state.archiveCursor, cursor)
})

test('document API preserves OPS continuation and rejects duplicate cursor before lookup', async () => {
  const { GET } = await import('../app/api/web/customer/documents/route.ts')
  const cursors = []
  state.resource = async (identity, resource, _id, query) => {
    assert.equal(resource, 'documents')
    assert.equal(identity.userId, state.user.id)
    const cursor = query?.get('cursor') ?? null
    cursors.push(cursor)
    return {
      data: [{ document_reference: cursor ? 'document_two' : 'document_one' }],
      page: { has_more: !cursor, next_cursor: cursor ? null : 'opaque+next/cursor' },
    }
  }
  const url = 'https://gridex.example.test/api/web/customer/documents'
  const first = await GET(new Request(url))
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'private, no-store')
  const initial = await first.json()
  assert.deepEqual(initial.page, { hasMore: true, nextCursor: 'opaque+next/cursor' })
  const second = await GET(new Request(`${url}?${new URLSearchParams({ cursor: initial.page.nextCursor })}`))
  assert.equal(second.status, 200)
  const continuation = await second.json()
  assert.deepEqual(continuation.page, { hasMore: false, nextCursor: null })
  assert.equal(continuation.data[0].document_reference, 'document_two')
  assert.equal((await GET(new Request(url + '?cursor=one&cursor=two'))).status, 400)
  assert.deepEqual(cursors, [null, 'opaque+next/cursor'])
})

test('partial OPS bundle distinguishes unavailable documents and notifications from successful empty lists', async () => {
  let unavailable = ['documents', 'notifications', 'documents', 'unknown_internal']
  state.bundle = async () => normalizePortalBundle({
    data: {
      profile: { display_name: 'Syntetisk kund', customer_number: 'KTEST001' },
      contracts: [state.contract],
      documents: [],
      notifications: [],
      bundle_status: { status: 'partial', complete: true, unavailable_sections: unavailable },
    },
  })
  const response = await getCustomerPortalOverview()
  assert.deepEqual(response.unavailableSections, ['documents', 'notifications'])
  assert.equal(response.authoritative, false)
  assert.equal(response.dataFreshness, 'partial')
  const overview = renderToStaticMarkup(await Dashboard({}))
  assert.match(overview, /Meddelanden kunde inte hämtas just nu/)
  assert.doesNotMatch(overview, /Inga meddelanden ännu/)
  assert.match(overview, /Syntetiskt kundavtal/)
  const customer = renderToStaticMarkup(await MinaSidor({}))
  assert.match(customer, /Dokument kunde inte hämtas just nu/)
  assert.doesNotMatch(customer, /Inga dokument visas ännu/)

  unavailable = ['documents']
  assert.match(renderToStaticMarkup(await Dashboard({})), /Inga meddelanden ännu/)
})

test('only the displayed unread notification can be marked read', async () => {
  const newest = { notification_reference: 'latest_notification', title: 'Senaste', is_read: true }
  const older = { notification_reference: 'older_notification', title: 'Äldre', is_read: false }
  state.notifications = [newest, older]
  const alreadyRead = renderToStaticMarkup(await Dashboard({}))
  assert.match(alreadyRead, /Senaste/)
  assert.doesNotMatch(alreadyRead, /Äldre|Markera som läst/)
  newest.is_read = false
  const unread = renderToStaticMarkup(await Dashboard({}))
  assert.match(unread, /Senaste/)
  assert.match(unread, /Markera som läst/)
})

test('notification projections preserve an unknown publication time across reads', async () => {
  state.notifications = [
    { notification_reference: 'undated_notification', title: 'Äldre notis' },
    { notification_reference: 'dated_notification', title: 'Daterad notis', created_at: '2026-12-01T10:00:00Z' },
  ]
  for (let count = 0; count < 2; count++) {
    const { notifications } = await getCustomerPortalOverview()
    assert.equal(notifications[0].created_at, null)
    assert.equal(Date.parse(notifications[1].created_at), Date.parse('2026-12-01T10:00:00Z'))
  }
})

test('reading an OPS notification confirms only the authoritative store', async () => {
  const calls = []
  const readAt = '2026-12-08T10:00:00Z'
  state.readNotifications = async (identity, request) => { calls.push({ identity, request }); return { readAt } }
  state.queue = () => { throw Error('Unexpected local service query') }
  const result = await markCustomerNotificationsRead({
    notificationIds: ['notification_abcdefghijklmnopqrstuvwx'], operationId: 'read-operation-test',
  })
  assert.deepEqual(result, { ok: true, opsSynced: true, localSynced: false, queued: false,
    receipt: { readAt, notificationIds: ['notification_abcdefghijklmnopqrstuvwx'] } })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].identity.userId, state.user.id)
  assert.deepEqual(calls[0].request, {
    notificationIds: ['notification_abcdefghijklmnopqrstuvwx'], operationId: 'read-operation-test',
  })
})

test('the web notification inbox can reach an older unread message through the verified customer cursor', async () => {
  const calls = []
  state.resource = async (identity, resource, reference, cursor) => {
    assert.equal(identity.userId, state.user.id)
    assert.equal(resource, 'notifications')
    assert.equal(reference, undefined)
    calls.push(cursor)
    return cursor === 'next+=/' ? {
      data: [{ notification_reference: 'notification_older', title: 'Äldre oläst', body: 'Tidigare besked', is_read: false,
        related_entity_type: 'invoice', related_entity_id: 'invoice_fixture', link_href: 'https://external.invalid' }],
      page: { has_more: false, next_cursor: null },
    } : {
      data: [{ notification_reference: 'notification_newer', title: 'Nyare läst', message: '', body: 'Ska inte visas', status: 'read' }],
      page: { notifications: { has_more: true, next_cursor: 'next+=/' } },
    }
  }
  const first = renderToStaticMarkup(await Inbox({ searchParams: Promise.resolve({ view: 'unread' }) }))
  assert.match(first, /Inga olästa meddelanden på den här sidan/)
  assert.match(first, /view=unread&amp;cursor=next%2B%3D%2F/)
  assert.doesNotMatch(first, /Nyare läst|Ska inte visas/)
  const all = renderToStaticMarkup(await Inbox({ searchParams: Promise.resolve({}) }))
  assert.match(all, /Nyare läst/)
  assert.doesNotMatch(all, /Ska inte visas/)
  const next = renderToStaticMarkup(await Inbox({ searchParams: Promise.resolve({ view: 'unread', cursor: 'next+=/' }) }))
  assert.match(next, /Äldre oläst|Tidigare besked/)
  assert.match(next, /href="\/app-lank\/faktura\/invoice_fixture"/)
  assert.doesNotMatch(next, /external\.invalid|Visa fler meddelanden/)
  const api = await listNotifications(new Request('https://gridex.invalid/api/web/customer/notifications?cursor=next%2B%3D%2F'))
  assert.equal(api.status, 200)
  const page = await api.json()
  assert.equal(page.data[0].read_status, 'unread')
  assert.equal(page.data[0].created_at, null)
  assert.equal(page.page.hasMore, false)
  const invalid = await listNotifications(new Request('https://gridex.invalid/api/web/customer/notifications?cursor=one&cursor=two'))
  assert.equal(invalid.status, 400)
  assert.deepEqual(calls, [null, null, 'next+=/', 'next+=/'])
})

test('web invoice list separates production and credits, preserves zero and hides paid debt', async () => {
  const {default: invoices} = await import('../app/dashboard/invoices/page.tsx')
  const item = { invoice_reference:'invoice_synthetic_issued', invoice_number:'TEST-issued', status:'issued',
    amount_inc_vat:125, currency:'SEK', amount_to_pay:25, credited_amount:25, remaining_amount:0 }
  state.resource = async (identity, resource) => {
    assert.equal(identity.userId, state.user.id)
    assert.equal(resource, 'invoices')
    return { data:[item] }
  }
  const read = async () => (await renderWithAsyncSections(await invoices({searchParams:Promise.resolve({})})))
    .replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
  const first = await read()
  assert.match(first,/Belopp inklusive moms 125/)
  assert.match(first,/Efter produktionsersättning 25/)
  assert.match(first,/Krediterat 25/)
  assert.match(first,/Att betala 0/)
  item.remaining_amount = null
  assert.doesNotMatch(await read(),/Att betala/)
  item.remaining_amount = 25
  item.credited_amount = 0
  item.status = 'paid'
  assert.doesNotMatch(await read(),/Att betala/)
})
