import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPublicChargingOffers, parsePublicChargingOffers } from '../lib/charging/publicOffers.ts'

const oldOrigin = 'https://ladda.flexexa.com'
const newOrigin = 'https://ladda.gridex.se'
const checkoutPath = '/elbilsabonnemang/flexexa/orderoversikt?partner=gridex'
const termsVersion = 'privat-2026-11-13-v5'
const termsPath = `/terms/${termsVersion}.pdf`

function publishedCatalog() {
  const conditions = {
    currency: 'SEK',
    interval: 'month',
    vat_included: true,
    purchase_available: false,
    availability_reason: 'Nya köp är stängda.',
    terms_version: termsVersion,
    terms_url: oldOrigin + termsPath,
    initial_binding_months: 2,
    renewal_binding_months: 2,
    notice_months: 1,
  }
  return {
    version: 'flexexa-partner-offers-2026-11-13-v2',
    partner_code: 'gridex',
    offers: [
      { ...conditions, id: 'flexexa', amount_minor: 166000, url: oldOrigin + checkoutPath },
      { ...conditions, id: 'flexexa-gridex', amount_minor: 157000, url: oldOrigin + '/elbilsabonnemang/flexexa-gridex?partner=gridex' },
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

test('the published new checkout can keep an old PDF or use its exact new address', () => {
  const catalog = publishedCatalog()
  catalog.offers[0].url = newOrigin + checkoutPath
  catalog.offers[1].url = catalog.offers[1].url.replace(oldOrigin, newOrigin)
  catalog.offers[1].terms_url = newOrigin + termsPath
  const result = parsePublicChargingOffers(catalog)

  assert.deepEqual(result?.offers.map(offer => offer.destination), catalog.offers.map(offer => offer.url))
  assert.deepEqual(result?.offers.map(offer => offer.termsUrl), [oldOrigin + termsPath, newOrigin + termsPath])
  assert.deepEqual(result?.offers.map(offer => offer.amountMinor), [166000, 157000])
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
