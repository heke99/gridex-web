import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import ts from 'typescript'

const seams = new Map([
  ['./getAdminContext', 'export const getAdminContext = async () => globalThis.adminPricingFixture.context'],
  ['next/navigation', 'export const redirect = path => { throw new Error(`redirect:${path}`) }'],
  ['next/cache', 'export const revalidatePath = path => globalThis.adminPricingFixture.revalidated.push(path)'],
  ['@/lib/website/publicContractFeed', 'export const loadWebsitePublicContractFeed = input => globalThis.adminPricingFixture.readFeed(input)'],
])

registerHooks({
  resolve(specifier, context, next) {
    if (seams.has(specifier)) {
      return { url: 'data:text/javascript,' + encodeURIComponent(seams.get(specifier)), shortCircuit: true }
    }
    if (specifier === 'next/link') return next('next/link.js', context)
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.tsx')) {
      const source = readFileSync(new URL(url), 'utf8')
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
      })
      return { source: outputText, format: 'module', shortCircuit: true }
    }
    return next(url, context)
  },
})

const { importPostalAreas, savePostalArea } = await import('../app/admin/postal-areas/actions.ts')
const { resolvePriceAreaForPostalCode } = await import('../lib/gridex/postalAreas.ts')
const { default: PricingPage } = await import('../app/admin/pricing/page.tsx')

function fixture() {
  const state = { writes: [], revalidated: [], postalCodes: new Map(), readTypes: [] }
  const records = {
    contract_products: [{ id: 'local-contract', name: 'Lokalt avtal', slug: 'local', contract_type: 'fixed', is_active: true }],
    contract_pricing_versions: [{ id: 'local-v7', contract_id: 'local-contract', version_number: 7, is_published: true, valid_from: '2020-01-01' }],
    pricing_version_audit: [],
  }
  state.context = {
    isAdmin: true, permissions: ['admin.access'],
    supabase: { from(table) {
      if (table === 'gridex_postal_code_price_area') return {
        async upsert(rows, options) {
          assert.deepEqual(options, { onConflict: 'postal_code' })
          state.writes.push(rows)
          if (state.writeError) return { error: { code: '57014' } }
          for (const row of rows) state.postalCodes.set(row.postal_code, row)
          return { error: null }
        },
        select() { return this },
        eq(column, key) { assert.equal(column, 'postal_code'); this.key = key; return this },
        async maybeSingle() { return { data: state.postalCodes.get(this.key), error: null } },
      }
      assert.ok(Object.hasOwn(records, table))
      return { select() { return this }, in() { return this }, order() { return this }, async returns() {
        return { data: records[table], error: null }
      } }
    } },
  }
  state.readFeed = async ({ customerType }) => {
    state.readTypes.push(customerType)
    if (customerType === 'business') throw new Error('Synthetic public catalogue outage')
    return {
      snapshot: { stale: state.stale ?? false, publication_revision: 82, fetched_at: '2026-12-09T00:03:00Z' },
      cards: [{ display: { onlineReady: true }, contract: {
        price_areas: ['SE3'], price_options: [{ customer_type: 'private', price_option_reference: 'public-price', area_prices: [],
          binding_months: 0, auto_renew_enabled: false, renewal_term_months: null }],
      } }],
    }
  }
  globalThis.adminPricingFixture = state
  return state
}

function form(fields) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}

test('postal import checks all rows and saves the corrected batch through the customer lookup', async () => {
  const state = fixture()
  const rejected = await importPostalAreas({}, form({ bulk: '123 45,SE3\r\n\r\nABCDE,SE2\r\n21100,SE9\r\n12345,SE4\r\n90300,SE2,extra' }))
  assert.deepEqual(rejected.rows.map(({ line }) => line), [3, 4, 5, 6])
  assert.match(rejected.rows[2].message, /rad 1/)
  assert.equal(state.writes.length, 0)
  assert.deepEqual(await importPostalAreas({}, form({ bulk: '123 45,SE3\n12345,SE3\n21100,SE4' })), { saved: 2 })
  assert.equal(state.writes.length, 1)
  assert.deepEqual(state.revalidated, ['/admin/postal-areas'])
  assert.deepEqual(await resolvePriceAreaForPostalCode(state.context.supabase, '123 45'), {
    postalCode: '12345', priceArea: 'SE3', source: 'admin',
  })
})

test('postal actions check permission and report an unconfirmed database write without a success receipt', async () => {
  const state = fixture()
  const valid = form({ postal_code: '12345', price_area: 'SE3' })
  state.context.permissions = []
  await assert.rejects(importPostalAreas({}, form({ bulk: '12345,SE3' })), /Permission denied/)
  await assert.rejects(savePostalArea({}, valid), /Permission denied/)
  state.context.permissions = ['admin.access']
  assert.ok((await savePostalArea({}, form({ postal_code: 'ABCDE', price_area: 'SE3' }))).error)
  assert.equal(state.writes.length, 0)
  state.writeError = true
  assert.equal((await savePostalArea({}, valid)).saved, undefined)
  assert.deepEqual(state.revalidated, [])
  state.writeError = false
  assert.deepEqual(await savePostalArea({}, valid), { saved: 1 })
})

async function pricingHtml() {
  const stream = await renderToReadableStream(createElement(PricingPage))
  await stream.allReady
  return new Response(stream).text()
}

test('pricing admin shows local versions independently of the public segment and area', async () => {
  const state = fixture()
  const html = await pricingHtml()
  assert.deepEqual(state.readTypes.sort(), ['business', 'private'])
  assert.match(html, /Aktiv lokal prisversion.*v7/)
  assert.match(html, /OPS-revision.*82/)
  assert.match(html, /SE3<\/dt><dd[^>]*>1<\/dd>/)
  assert.match(html, /SE1<\/dt><dd[^>]*>0<\/dd>/)
  assert.match(html, /Företag.*Katalogen är tillfälligt otillgänglig/)

  state.stale = true
  const staleHtml = await pricingHtml()
  assert.match(staleHtml, /Ny digital teckning är pausad/)
  assert.doesNotMatch(staleHtml, /SE3<\/dt>/)
  assert.match(staleHtml, /Aktiv lokal prisversion.*v7/)
})
