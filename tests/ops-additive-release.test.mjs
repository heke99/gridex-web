// The live site must read answers from both Ops API document 2026-12-29.1 and
// 2027-01-01.2, whichever document is checked in here. OPS_RELEASES_DIR may
// point at the published Ops documents to prove the fixtures against them.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

process.env.GRIDEX_API_KEY = 'gridex_additive_release_synthetic'
process.env.GRIDEX_OPS_API_URL = 'https://app.gridex.se/api/v1'
const { GRIDEX_CUSTOMER_PORTAL_API_CONTRACT_VERSION: runtime } = await import('../lib/ops/contract.ts')
const { fetchOpsCustomerPortalBundle, fetchOpsCustomerResource } = await import('../lib/ops/client/portalConsistency.ts')
const { parseOpsPublicContractsPayload } = await import('../lib/ops/client.ts')
const { toBrowserPublicContract } = await import('../lib/website/publicDtos.ts')

const releases = { old: '2026-12-29.1', new: '2027-01-01.2' }
const identity = { userId: '11111111-1111-4111-8111-111111111111', email: 'kund@example.invalid', customerNumber: 'KTEST0001' }
const invoice = 'invoice_' + 'A'.repeat(32)
const originalFetch = globalThis.fetch, originalWarn = console.warn
console.warn = () => {}
after(() => { globalThis.fetch = originalFetch; console.warn = originalWarn })

const portalRows = isNew => ({
  contract: { contract_reference: 'contract_synthetic', status: 'active', notice_months: isNew ? 0 : 1, ...(isNew && { notice_days: 14 }) },
  document: { document_reference: 'document_synthetic', title: 'Avtal', ...(isNew && { contract_reference: 'contract_synthetic' }) },
  power: { power_of_attorney_reference: 'poa_synthetic', status: 'revoked', valid_to: null, ...(isNew && { revoked_at: '2027-01-01T10:00:00.000Z' }) },
})
function portalData(rows) {
  return {
    '/api/v1/customer/contracts': [rows.contract],
    '/api/v1/customer/documents': [rows.document],
    '/api/v1/customer/powers-of-attorney': [rows.power],
    ['/api/v1/customer/invoices/' + invoice]: { invoice: { invoice_reference: invoice }, documents: [rows.document] },
    '/api/v1/customer/portal-bundle': { profile: { customer_number: 'KTEST0001' }, contracts: [rows.contract], documents: [rows.document], powers_of_attorney: [rows.power] },
  }
}
const envelope = data => ({ data, request_id: 'synthetic-request', contract_schema_version: runtime })
function serve(data) {
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname
    assert.ok(Object.hasOwn(data, path), path)
    return Response.json(envelope(data[path]), { headers: { 'X-Gridex-Contract-Version': runtime } })
  }
}
function publicPayload(isNew) {
  const payload = JSON.parse(readFileSync(new URL('./fixtures/public-contracts.ops-verified-variable.json', import.meta.url), 'utf8'))
  if (!isNew) return payload
  const [offer] = payload.data
  offer.notice_days = 14; offer.notice_months = 0
  offer.pricing_snapshot = { notice_days: 14, notice_months: 0 }
  Object.assign(offer.price_options[0], { notice_days: 14, notice_months: 0 })
  return payload
}

for (const [name, version] of Object.entries(releases)) {
  const isNew = name === 'new'
  test('customer pages read every changed answer from Ops API document ' + version, async () => {
    const data = portalData(portalRows(isNew)); serve(data)
    for (const resource of ['contracts', 'documents', 'powers-of-attorney']) {
      assert.deepEqual((await fetchOpsCustomerResource(identity, resource)).data, data['/api/v1/customer/' + resource])
    }
    assert.equal((await fetchOpsCustomerResource(identity, 'invoices', invoice)).data.documents.length, 1)
    const bundle = await fetchOpsCustomerPortalBundle(identity)
    assert.deepEqual([bundle.contracts.length, bundle.documents.length, bundle.powersOfAttorney.length], [1, 1, 1])
  })
  test('public offers stay open with Ops API document ' + version, () => {
    const parsed = parseOpsPublicContractsPayload(publicPayload(isNew))
    assert.equal(parsed.contracts.length, 1); assert.equal(parsed.blockedContracts.length, 0)
    assert.equal(toBrowserPublicContract(parsed.contracts[0]).price_options.length, 1)
  })
  test('known fields are still checked with Ops API document ' + version, async () => {
    for (const change of [row => { delete row.contract_reference }, row => { row.status = 1 }]) {
      const rows = portalRows(isNew); change(rows.contract); serve(portalData(rows))
      await assert.rejects(fetchOpsCustomerResource(identity, 'contracts'), error => error.status === 502)
    }
    const payload = publicPayload(isNew); payload.data[0].price_options[0].markup = '1'
    assert.equal(parseOpsPublicContractsPayload(payload).contracts.length, 0)
  })
  const directory = process.env.OPS_RELEASES_DIR && join(process.env.OPS_RELEASES_DIR, version)
  test('fixtures follow the published Ops document ' + version, { skip: !directory }, () => {
    assert.ok(existsSync(directory))
    const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true }); addFormats(ajv)
    const load = file => JSON.parse(readFileSync(join(directory, file), 'utf8'))
    const portal = load('customer-portal-v1.json'), website = load('website-integration-v1.json')
    ajv.addSchema(portal, 'portal'); ajv.addSchema(website, 'website')
    const pointer = path => path.replaceAll('~', '~0').replaceAll('/', '~1').replaceAll('{', '%7B').replaceAll('}', '%7D')
    for (const [path, value] of Object.entries(portalData(portalRows(isNew)))) {
      const template = path.startsWith('/api/v1/customer/invoices/') ? '/api/v1/customer/invoices/{id}' : path
      const validate = ajv.getSchema(`portal#/paths/${pointer(template)}/get/responses/200/content/application~1json/schema`)
      assert.ok(validate(envelope(value)), path + JSON.stringify(validate.errors))
    }
    const validate = ajv.getSchema('website#/components/schemas/PublicContract')
    assert.ok(validate(publicPayload(isNew).data[0]), JSON.stringify(validate.errors))
  })
}
