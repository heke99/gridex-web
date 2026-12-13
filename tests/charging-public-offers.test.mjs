import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPublicChargingOffers, parsePublicChargingOffers } from '../lib/charging/publicOffers.ts'
import { publicChargingPortalHref, qualifiedPublicChargingPortalHref } from '../lib/charging/publicPortal.mjs'

const oldOrigin = 'https://ladda.flexexa.com'
const newOrigin = 'https://ladda.gridex.se'
const checkoutPath = '/elbilsabonnemang/flexexa/orderoversikt?partner=gridex'
const gridexCheckoutPath = '/elbilsabonnemang/laddabonnemang/orderoversikt?partner=gridex'
const gridexCombinedPath = '/elbilsabonnemang/el-och-laddning?partner=gridex'
const termsVersion = 'privat-2026-11-13-v5'
const termsPath = `/terms/${termsVersion}.pdf`

function setPortalOrigin(t, value) {
  const previous = process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN
  process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN = value
  t.after(() => {
    if (previous === undefined) delete process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN
    else process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN = previous
  })
}

function publishedCatalog() {
  const conditions = {
    currency: 'SEK',
    interval: 'month',
    vat_included: true,
    purchase_available: false,
    availability_reason: 'Nya köp är stängda.',
    terms_version: termsVersion,
    terms_url: oldOrigin + termsPath,
    price_condition: 'Behåll ditt nuvarande elavtal.',
    initial_binding_months: 2,
    renewal_binding_months: 2,
    notice_months: 1,
  }
  return {
    version: 'flexexa-partner-offers-2026-11-13-v2',
    partner_code: 'gridex',
    offers: [
      { ...conditions, id: 'flexexa', amount_minor: 166000, url: oldOrigin + checkoutPath },
      { ...conditions, id: 'flexexa-gridex', amount_minor: 157000, url: oldOrigin + '/elbilsabonnemang/flexexa-gridex?partner=gridex', price_condition: 'Priset för Flexexa gäller vid bekräftad elleverans från Gridex.' },
    ],
  }
}

test('published old links keep their prices, closed purchase state and versioned terms', () => {
  const result = parsePublicChargingOffers(publishedCatalog())
  assert.deepEqual(result?.offers.map(({ amountMinor, purchaseAvailable }) => [amountMinor, purchaseAvailable]), [
    [166000, false],
    [157000, false],
  ])
  assert.equal(result?.offers[0].destination, oldOrigin + checkoutPath)
  assert.equal(result?.offers[0].termsUrl, oldOrigin + termsPath)
})

test('published Gridex destinations accept both canonical and legacy aliases', () => {
  const catalog = publishedCatalog()
  catalog.offers[0].url = newOrigin + gridexCheckoutPath
  catalog.offers[1].url = newOrigin + gridexCombinedPath
  catalog.offers[1].terms_url = newOrigin + termsPath
  const result = parsePublicChargingOffers(catalog)

  assert.deepEqual(result?.offers.map(offer => offer.destination), catalog.offers.map(offer => offer.url))
  assert.deepEqual(result?.offers.map(offer => offer.termsUrl), [oldOrigin + termsPath, newOrigin + termsPath])
  assert.deepEqual(result?.offers.map(offer => offer.amountMinor), [166000, 157000])
  catalog.offers[0].url = newOrigin + checkoutPath
  assert.equal(parsePublicChargingOffers(catalog)?.offers[0].destination, newOrigin + checkoutPath)
})

test('the combined price must be lower than the ordinary charging price', () => {
  for (const amount of [166000, 166001]) {
    const catalogue = publishedCatalog()
    catalogue.offers[1].amount_minor = amount
    assert.equal(parsePublicChargingOffers(catalogue), null)
  }
})

test('checkout rejects other hosts, protocols, ports, credentials, paths and parameters', () => {
  for (const url of [
    'http://ladda.gridex.se' + checkoutPath,
    'https://ladda.gridex.se:443' + checkoutPath,
    'https://ladda.gridex.se.example.test' + checkoutPath,
    'https://name:password@ladda.gridex.se' + checkoutPath,
    newOrigin + '/bestallningar?partner=gridex',
    newOrigin + '/elbilsabonnemang/flexexa-gridex?partner=gridex',
    newOrigin + checkoutPath + '&partner=gridex',
    oldOrigin + checkoutPath + '&next=%2F',
    newOrigin + checkoutPath + '#return',
    '//ladda.gridex.se' + checkoutPath,
  ]) {
    const catalog = publishedCatalog()
    catalog.offers[0].url = url
    assert.equal(parsePublicChargingOffers(catalog), null, url)
  }
})

test('terms must use the exact PDF path for the published version', () => {
  for (const url of [
    newOrigin + '/terms/privat-2026-11-13-v4.pdf',
    newOrigin + termsPath + '?download=1',
    newOrigin + termsPath + '#page=1',
    'https://ladda.gridex.se.example.test' + termsPath,
    'https://name@ladda.gridex.se' + termsPath,
    'http://ladda.flexexa.com' + termsPath,
  ]) {
    const catalog = publishedCatalog()
    catalog.offers[0].terms_url = url
    assert.equal(parsePublicChargingOffers(catalog), null, url)
  }
})

test('catalogue fetch keeps the fixed endpoint and refuses redirects', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://www.flexexa.com/api/v1/partners/gridex/offers')
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    return Response.json(publishedCatalog())
  })
  assert.equal((await loadPublicChargingOffers())?.offers.length, 2)
})

test('ordinary portal links switch together and reject origins outside the migration', t => {
  setPortalOrigin(t, `${newOrigin}/`)
  assert.equal(publicChargingPortalHref('signIn'), newOrigin + '/')
  assert.equal(publicChargingPortalHref('orders'), newOrigin + '/bestallningar')
  assert.equal(publicChargingPortalHref('partnerOrders'), newOrigin + '/bestallningar?partner=gridex')
  assert.equal(publicChargingPortalHref('partnerChargingOffer'), newOrigin + gridexCheckoutPath)

  for (const invalid of ['http://ladda.gridex.se', newOrigin + '/auth/callback', newOrigin + '?return=1',
    newOrigin + '#return', 'https://ladda.gridex.se:443', 'https://ladda.gridex.se.other.test',
    'https://user@ladda.gridex.se', '']) {
    process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN = invalid
    assert.equal(publicChargingPortalHref('signIn'), oldOrigin + '/', invalid)
  }
})

test('public offer navigation works before the Gridex customer portal opens', t => {
  setPortalOrigin(t, newOrigin)
  const flag = 'GRIDEX_CHARGING_CUSTOMER_PORTAL_ENABLED'
  const previous = process.env[flag]
  t.after(() => {
    if (previous === undefined) delete process.env[flag]
    else process.env[flag] = previous
  })

  const customerPaths = {
    signIn: '/',
    orders: '/bestallningar',
    products: '/produkter',
    partnerOrders: '/bestallningar?partner=gridex',
    subscriptionInvitation: '/ta-emot-abonnemang',
    driverInvitation: '/forarinbjudan',
  }
  delete process.env[flag]
  for (const route of Object.keys(customerPaths)) {
    assert.equal(qualifiedPublicChargingPortalHref(route), undefined, route)
  }
  assert.equal(qualifiedPublicChargingPortalHref('partnerChargingOffer'), newOrigin + gridexCheckoutPath)

  process.env[flag] = 'true'
  for (const [route, path] of Object.entries(customerPaths)) {
    assert.equal(qualifiedPublicChargingPortalHref(route), newOrigin + path)
  }

  for (const origin of [oldOrigin, newOrigin + '/auth/callback']) {
    process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN = origin
    for (const route of [...Object.keys(customerPaths), 'partnerChargingOffer']) {
      assert.equal(qualifiedPublicChargingPortalHref(route), undefined, route)
    }
  }
})

test('the Gridex portal uses canonical navigation and hosts the same released terms version', async t => {
  setPortalOrigin(t, newOrigin)
  const catalog = publishedCatalog()
  t.mock.method(globalThis, 'fetch', async () => Response.json(catalog))
  const original = parsePublicChargingOffers(catalog)
  const switched = await loadPublicChargingOffers()
  assert.ok(original && switched)
  assert.deepEqual(switched.offers, original.offers.map((offer, index) => ({
    ...offer,
    destination: newOrigin + [gridexCheckoutPath, gridexCombinedPath][index],
    termsUrl: newOrigin + termsPath,
  })))

  delete process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN
  assert.deepEqual(await loadPublicChargingOffers(), original)
  process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN = newOrigin
  const newVersion = 'privat-2026-12-11-v6'
  catalog.offers[0].terms_version = newVersion
  catalog.offers[0].terms_url = `${oldOrigin}/terms/${newVersion}.pdf`
  assert.equal((await loadPublicChargingOffers())?.offers[0].termsUrl, `${newOrigin}/terms/${newVersion}.pdf`)

  const otherVersion = 'privat-2027-01-11-v7'
  catalog.offers[0].terms_version = otherVersion
  catalog.offers[0].terms_url = `${oldOrigin}/terms/${otherVersion}.pdf`
  assert.equal((await loadPublicChargingOffers())?.offers[0].termsUrl, catalog.offers[0].terms_url)

  catalog.offers[0].url = 'https://ladda.gridex.se.other.test' + checkoutPath
  assert.equal(await loadPublicChargingOffers(), null)
})

test('Gridex partner API returns only Gridex names and links, preserving approved price and terms', async t => {
  const { GET, OPTIONS } = await import('../app/api/v1/partners/[partner]/offers/route.ts')
  setPortalOrigin(t, newOrigin)
  const upstream = publishedCatalog()
  upstream.offers[0].purchase_available = true
  upstream.offers[1].availability_reason = 'Se flexexa.com för information.'
  const fetchCatalogue = t.mock.method(globalThis, 'fetch', async () => Response.json(upstream))
  const request = new Request('https://gridex.se/api/v1/partners/gridex/offers', {
    headers: { Origin: 'https://partner.example', Cookie: 'unrelated=session' },
  })
  const get = partner => GET(request, { params: Promise.resolve({ partner }) })

  const unknown = await get('other')
  assert.equal(unknown.status, 404)
  assert.equal(unknown.headers.get('Cache-Control'), 'no-store')
  assert.equal(fetchCatalogue.mock.callCount(), 0)
  const response = await get('gridex')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*')
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=60')
  assert.equal(response.headers.get('Set-Cookie'), null)
  assert.equal(fetchCatalogue.mock.calls[0].arguments[1].headers, undefined)
  const body = await response.text()
  assert.doesNotMatch(body, /flexexa/i)
  const catalogue = JSON.parse(body)
  assert.equal(catalogue.version, 'gridex-partner-offers-2026-11-13-v2')
  assert.equal(catalogue.landing_url, 'https://gridex.se/partner/gridex')
  assert.equal(catalogue.energy_wizard_url, 'https://gridex.se/energiguide?partner=gridex')
  assert.deepEqual(catalogue.offers.map(offer => [offer.id, offer.amount_minor, offer.purchase_available, offer.terms_url, offer.url]), [
    ['laddabonnemang', 166000, true, newOrigin + termsPath, newOrigin + gridexCheckoutPath],
    ['el-och-laddning', 157000, false, newOrigin + termsPath, newOrigin + gridexCombinedPath],
  ])
  assert.equal(catalogue.offers[0].availability_reason, null)
  assert.equal(catalogue.offers[1].availability_reason, 'Kontakta Gridex för aktuellt köpläge.')
  assert.match(catalogue.offers[1].price_condition, /bekräftad elleverans/)
  const schemas = JSON.parse(readFileSync(new URL('../public/openapi/partner-offers-v1.json', import.meta.url))).components.schemas
  assert.deepEqual(Object.keys(catalogue).sort(), [...schemas.PartnerCatalogue.required].sort())
  assert.deepEqual(Object.keys(catalogue.offers[0]).sort(), [...schemas.Offer.required].sort())
  assert.equal(OPTIONS().status, 204)

  upstream.offers[0].terms_version = 'privat-2027-01-11-v7'
  upstream.offers[0].terms_url = `${oldOrigin}/terms/${upstream.offers[0].terms_version}.pdf`
  const unavailable = await get('gridex')
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await unavailable.json(), { error: 'OFFER_CATALOG_UNAVAILABLE' })

  process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN = oldOrigin
  assert.equal((await get('gridex')).status, 503)
  assert.equal(fetchCatalogue.mock.callCount(), 3)
})

test('a closed Gridex catalogue can be displayed before the charging portal opens', async t => {
  const { GET } = await import('../app/api/v1/partners/[partner]/offers/route.ts')
  setPortalOrigin(t, oldOrigin)
  delete process.env.GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN

  const upstream = publishedCatalog()
  const version = 'privat-2026-12-11-v6'
  const termsUrl = `${newOrigin}/terms/${version}.pdf`
  upstream.offers.forEach(offer => {
    offer.terms_version = version
    offer.terms_url = termsUrl
  })
  let termsStatus = 200
  const fetchCatalogue = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    if (url === termsUrl) {
      assert.equal(options.method, 'HEAD')
      return new Response(null, { status: termsStatus, headers: { 'Content-Type': 'application/pdf' } })
    }
    assert.equal(url, 'https://www.flexexa.com/api/v1/partners/gridex/offers')
    return Response.json(upstream)
  })
  const request = new Request('https://gridex.se/api/v1/partners/gridex/offers')
  const read = () => GET(request, { params: Promise.resolve({ partner: 'gridex' }) })

  const response = await read()
  assert.equal(response.status, 200)
  assert.equal(fetchCatalogue.mock.callCount(), 2)
  const catalogue = await response.json()
  assert.deepEqual(catalogue.offers.map(offer => [offer.purchase_available, offer.terms_url, offer.url]), [
    [false, termsUrl, newOrigin + gridexCheckoutPath],
    [false, termsUrl, newOrigin + gridexCombinedPath],
  ])
  assert.equal(qualifiedPublicChargingPortalHref('orders'), undefined)

  termsStatus = 404
  assert.equal((await read()).status, 503)
  termsStatus = 200
  upstream.offers[0].purchase_available = true
  assert.equal((await read()).status, 503)
  upstream.offers[0].purchase_available = false
  upstream.offers[0].terms_url = `${oldOrigin}/terms/${version}.pdf`
  assert.equal((await read()).status, 503)
  upstream.offers[0].terms_url = termsUrl
  upstream.offers[1].amount_minor = upstream.offers[0].amount_minor
  assert.equal((await read()).status, 503)
  assert.equal(fetchCatalogue.mock.calls.filter(call => call.arguments[0] === termsUrl).length, 2)
})
