import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import ts from 'typescript'

const seams = new Map([
  ['./getAdminContext', 'export const getAdminContext = async () => globalThis.adminPricingFixture.context'],
  ['@/lib/supabase/service', 'export const supabaseService = { rpc: async name => { globalThis.adminPricingFixture.writes.push(name); return {error:null} } }'],
  ['@/lib/auth/audit', 'export const logPermissionAudit = async () => {}'],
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
  state.rows = [{ contract_id: 'local-contract', pricing_version_id: 'local-v7', price_area: 'SE1',
    markup_ore: '1.25', fixed_price_ore: 74.2, variable_fee_ore: 0, monthly_fee_sek: 39, updated_at: '2026-01-01T00:00:00Z' }]
  state.records = records
  state.context = {
    isAdmin: true, roles: ['pricing_manager'], permissions: ['admin.access', 'pricing.read', 'pricing.write'],
    supabase: { from(table) {
      if (['gridex_spot_area_settings', 'gridex_portfolio_area_pricing'].includes(table)) {
        const filters = {}
        let payload
        return {
          select() { return this }, in() { return this },
          eq(key, value) { filters[key] = value; return this },
          is(key, value) { assert.equal(value, null); filters[key] = value; return this },
          update(row) { payload = row; return this },
          async returns() { return state.readError ? { error: { code: 'read-error' }, data: null } : { data: state.rows, error: null } },
          async maybeSingle() {
            if (state.concurrentChange) return { error: null, data: null }
            state.writes.push({ table, filters, payload })
            return { data: filters, error: null }
          },
        }
      }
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
      return { select() { return this }, eq() { return this }, in() { return this }, order() { return this }, async returns() {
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
  state.context.permissions = ['admin.access', 'support.access']
  await assert.rejects(importPostalAreas({}, form({ bulk: '12345,SE3' })), /Permission denied/)
  await assert.rejects(savePostalArea({}, valid), /Permission denied/)
  state.context.permissions = ['admin.access', 'pricing.write']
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

const access = await import('../app/admin/pricing/access.ts')
const { canAccessByRule } = await import('../lib/admin/guards.ts')
const products = await import('../app/admin/contracts/actions.ts')
const drafts = await import('../app/admin/pricing/[slug]/actions.ts')
const prices = await import('../app/admin/pricing/actions.ts')

test('customer service cannot enter price pages, call price actions or modify contracts', async () => {
  const state = fixture()
  state.context.roles = ['customer_service_agent']
  state.context.permissions = ['admin.access', 'support.access']
  for (const rule of [access.pricingRead, access.contractsRead, access.spotRead, access.portfolioRead, access.postalRead]) {
    assert.equal(canAccessByRule(state.context, rule), false)
  }
  await assert.rejects(PricingPage(), /redirect:\/admin/)
  for (const action of [...Object.values(products), ...Object.values(drafts), ...Object.values(prices)]) {
    await assert.rejects(action(new FormData()), /Permission denied/)
  }
  assert.deepEqual(state.writes, [])
  assert.deepEqual(state.readTypes, [])
})

test('price editing, approval and contract management require independent permissions', async () => {
  const state = fixture()
  const ctx = state.context
  assert.doesNotMatch(await pricingHtml(), /href="\/admin\/contracts"/)
  assert.equal(access.canPublishPricing(ctx), false)
  await assert.rejects(drafts.publishVersionAction(new FormData()), /Permission denied/)
  await assert.rejects(prices.unpublishPricingForContract('product'), /Permission denied/)
  ctx.roles = ['pricing_approver']
  ctx.permissions = ['admin.access', 'pricing.read', 'pricing.publish']
  for (const action of [drafts.savePricingAction, drafts.cloneVersionAction, drafts.createVersionAction]) {
    await assert.rejects(action(new FormData()), /Permission denied/)
  }
  ctx.roles = ['compliance_manager']
  ctx.permissions = ['admin.access', 'pricing.read']
  assert.equal(canAccessByRule(ctx, access.pricingRead), true)
  assert.equal(access.canPublishPricing(ctx), false)
  await assert.rejects(savePostalArea({}, form({ postal_code: '12345', price_area: 'SE3' })), /Permission denied/)
  ctx.roles = ['admin']
  ctx.permissions = ['admin.access', 'contracts.write']
  await assert.rejects(products.createContract(new FormData()), /Permission denied/)
  await assert.rejects(prices.unpublishPricingForContract('product'), /Permission denied/)
  assert.deepEqual(state.writes, [])
})

test('production publication requires an explicit grant even for administrators', async () => {
  const state = fixture()
  const ctx = state.context
  const previous = process.env.VERCEL_ENV
  try {
    process.env.VERCEL_ENV = 'production'
    for (const role of ['super_admin', 'admin', 'pricing_approver']) {
      ctx.roles = [role]
      ctx.permissions = ['admin.access']
      assert.equal(access.canPublishPricing(ctx), false)
      ctx.permissions.push('pricing.publish')
      assert.equal(access.canPublishPricing(ctx), role !== 'pricing_approver')
    }
    await assert.rejects(prices.unpublishPricingForContract('product'), /produktion/)
    assert.equal(state.writes.length, 0)
    ctx.permissions.push('pricing.publish_prod')
    await prices.unpublishPricingForContract('product')
    assert.deepEqual(state.writes, ['gridex_publish_pricing_v1'])
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = previous
  }
})

function elements(element, type) {
  if (Array.isArray(element)) return element.flatMap(child => elements(child, type))
  if (!element?.props) return []
  return [...(element.type === type ? [element] : []), ...elements(element.props.children, type)]
}

for (const [section, entitlement] of [['spot-settings', 'spot.write'], ['portfolio-pricing', 'portfolio.write']]) {
  test(section + ' checks fresh write rights after the form was opened', async () => {
    const { default: page } = await import('../app/admin/' + section + '/page.tsx')
    const state = fixture()
    state.context.permissions.push(entitlement)
    const open = await page()
    const save = elements(open, 'form')[0].props.action
    assert.equal(elements(open, 'button').length, 1)
    state.context.permissions = ['admin.access', 'pricing.write']
    const readOnly = await page()
    assert.equal(elements(readOnly, 'button').length, 0)
    assert.equal(elements(readOnly, 'input').filter(i => i.props.type !== 'hidden').every(i => i.props.disabled), true)
    await assert.rejects(save(form({ contract_id: 'local-contract' })), /Permission denied/)
    state.context.permissions = ['admin.access', 'support.access']
    await assert.rejects(page(), /redirect:\/admin/)
    assert.equal(state.writes.length, 0)
  })
}

for (const [section, entitlement, key, initial] of [
  ['spot-settings', 'spot.write', 'markup_ore', '1,25'],
  ['portfolio-pricing', 'portfolio.write', 'fixed_price_ore', '74,2'],
]) {
  test(section + ' binds existing prices to both keys, preserving real zeros and unversioned rows', async () => {
    const { default: page } = await import('../app/admin/' + section + '/page.tsx')
    const state = fixture()
    state.context.permissions.push(entitlement)
    state.rows.unshift({ ...state.rows[0], contract_id: 'other', markup_ore: 999, fixed_price_ore: 999 })
    state.rows.push({ ...state.rows[1], price_area: 'SE2', pricing_version_id: null, updated_at: null })
    const forms = elements(await page(), 'form')
    assert.equal(forms.length, 2)
    assert.deepEqual(elements(forms[0], 'input').map(i => i.props.defaultValue), [initial, '0', '39'])
    const values = form({ [key]: '1,90', variable_fee_ore: '0', monthly_fee_sek: '55' })
    for (const f of forms) await assert.rejects(f.props.action(values), /result=saved/)
    const [bound, unbound] = state.writes
    assert.equal(bound.filters.contract_id, 'local-contract')
    assert.equal(bound.filters.price_area, 'SE1')
    assert.equal(bound.filters.pricing_version_id, 'local-v7')
    assert.equal(bound.filters.updated_at, state.rows[1].updated_at)
    assert.equal(bound.filters[key], initial.replace(',', '.'))
    assert.equal(bound.payload[key], '1.90')
    assert.equal(bound.payload.variable_fee_ore, '0')
    assert.ok(!('pricing_version_id' in bound.payload))
    assert.equal(unbound.filters.pricing_version_id, null)
    assert.equal(unbound.filters.updated_at, null)
  })

  test(section + ' blocks failed or stale reads, mismatched versions and invalid amounts', async () => {
    const { default: page } = await import('../app/admin/' + section + '/page.tsx')
    const state = fixture()
    state.context.permissions.push(entitlement)
    const save = elements(await page(), 'form')[0].props.action
    const values = form({ [key]: '2,5', variable_fee_ore: '1', monthly_fee_sek: '55' })
    await assert.rejects(save(form({ [key]: 'bad' })), /result=invalid/)
    state.readError = true
    assert.equal(elements(await page(), 'form').length, 0)
    await assert.rejects(save(values), /result=failed/)
    state.readError = false
    state.concurrentChange = true
    await assert.rejects(save(values), /result=changed/)
    state.concurrentChange = false
    state.records.contract_pricing_versions[0].contract_id = 'unrelated'
    assert.equal(elements(await page(), 'form').length, 0)
    await assert.rejects(save(values), /result=changed/)
    state.rows = []
    assert.equal(elements(await page(), 'form').length, 0)
    assert.equal(state.writes.length, 0)
  })
}
