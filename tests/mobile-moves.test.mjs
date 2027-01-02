import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mobileMove } from '../lib/mobile/customerMoves.ts'
import { moveOutDateBounds } from '../lib/website/businessDate.ts'

const identity = { userId: 'user-2', customerNumber: 'kund-1' }
const date = moveOutDateBounds().max
const site = { facility_reference: 'site-11' }
const contract = { ...site, contract_reference: 'contract-1' }
const intent = { date, facilityReference: site.facility_reference }
const receipt = { ...site, requested_move_out_date: date, completion_reference: 'receipt-1', status: 'submitted' }
function request(data, options = {}) {
  return new Request('https://mobile.example.invalid/api/mobile/customer/move-out', {
    method: 'POST', headers: { authorization: 'Bearer fixture-access-token', 'content-type': 'application/json', 'idempotency-key': 'attempt-1234', ...options },
    body: JSON.stringify(data),
  })
}
function ports(overrides) {
  return {
    enabled: () => true,
    authenticate: async token => token === 'fixture-access-token' ? identity.userId : null,
    identity: async id => { assert.equal(id, identity.userId); return identity },
    bundle: async owner => { assert.deepEqual(owner, identity); return { sites: [site], contracts: [contract] } },
    available: async () => true,
    submit: async input => {
      assert.deepEqual(input.identity, identity)
      await input.verifyNewAttempt()
      return { pending: false, receipt }
    },
    ...overrides,
  }
}

test('app and web submit the same intent and accept only a matching receipt', async () => {
  const post = mobileMove('move-out', ports({ submit: async input => {
    await input.verifyNewAttempt()
    assert.deepEqual(input.moveOut, { ...site, requested_move_out_date: date, reason: 'customer_requested_move_out' })
    return { pending: false, receipt: { ...receipt, privateNote: 'hidden' } }
  } }))
  const response = await post(request(intent))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual((await response.json()).data, { accepted: true, status: 'submitted', date, facilityReference: 'site-11', reference: 'receipt-1' })
  for (const bad of [null, { ...receipt, facility_reference: 'site-22' }, { ...receipt, requested_move_out_date: '2020-01-01' }]) {
    const route = mobileMove('move-out', ports({ submit: async () => ({ pending: false, receipt: bad }) }))
    assert.equal((await route(request(intent))).status, 503)
  }
})

test('no change for invalid identity, payload, date or missing key', async () => {
  let writes = 0
  const post = mobileMove('move-out', ports({ submit: async () => { writes++ } }))
  for (const change of [{ customerId: 'other' }, { date: '2099-02-31' }, { date: '2999-01-02' }, { facilityReference: '' }, { contractReference: '' }]) {
    assert.equal((await post(request({ ...intent, ...change }))).status, 400)
  }
  assert.equal((await post(request(intent, { authorization: '' }))).status, 401)
  assert.equal((await post(request(intent, { authorization: 'Bearer other-identity-123' }))).status, 401)
  assert.equal((await post(request(intent, { 'idempotency-key': '' }))).status, 400)
  assert.equal((await post(request({ padding: 'x'.repeat(10000) }))).status, 413)
  assert.equal((await post(request(intent, { 'content-type': 'text/plain' }))).status, 415)
  assert.equal(writes, 0)
})

test('unavailable sections and mismatched contract or facility prevent a new attempt', async () => {
  const post = mobileMove('move-out', ports())
  for (const change of [{ contractReference: 'other' }, { facilityReference: 'other' }]) {
    assert.equal((await post(request({ ...intent, ...change }))).status, 409)
  }
  for (const section of ['sites', 'contracts']) {
    const route = mobileMove('move-out', ports({ bundle: async () => ({ sites: [site], contracts: [contract], bundleStatus: { unavailableSections: [section] } }) }))
    assert.equal((await route(request({ ...intent, contractReference: 'contract-1' }))).status, 409)
  }
})

test('pending is never a completed receipt and replay survives midnight', async () => {
  const post = mobileMove('move-out', ports({ submit: async () => ({ pending: true, receipt: null }) }))
  const response = await post(request(intent))
  assert.equal(response.status, 202)
  assert.equal((await response.json()).data.status, 'pending')
  const yesterday = '2020-01-01'
  const replay = mobileMove('move-out', ports({
    bundle: async () => { throw Error('unexpected lookup') },
    submit: async () => ({ pending: false, receipt: { ...receipt, requested_move_out_date: yesterday } }),
  }))
  assert.equal((await replay(request({ ...intent, date: yesterday }))).status, 200)
})

test('move-in starts a fresh checkout only when available, never writes to the former site', async () => {
  const start = mobileMove('move-in', ports({ submit: async () => { throw Error('unexpected move out') } }))
  assert.deepEqual((await (await start(request({ date }))).json()).data, { accepted: true, status: 'checkout_required', date })
  for (const data of [{ date: '2020-01-01' }, intent, { date, redirect: 'https://other.invalid' }, { date, price: 10 }]) {
    assert.equal((await start(request(data))).status, 400)
  }
  const offline = mobileMove('move-in', ports({ available: async () => false }))
  assert.equal((await offline(request({ date }))).status, 409)
  const disabled = mobileMove('move-in', ports({ enabled: () => false }))
  assert.equal((await disabled(request({ date }))).status, 404)
})

test('the verified mobile date reaches the signup price calculator and cannot override an existing offer', async () => {
  const { readFileSync } = await import('node:fs')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { normalizePublicContractApiPayload } = await import('../lib/website/publicContractContract.ts')
  const { default: signupPage } = await import('../app/(public)/teckna-avtal/page.tsx')
  globalThis.__moveOffer = normalizePublicContractApiPayload(JSON.parse(
    readFileSync(new URL('./fixtures/public-contracts.ops-2026-10-04.1.json', import.meta.url), 'utf8')).data[0])
  globalThis.__customerJourney = { client: { auth: { getUser: async () => ({ data: { user: null } }) } } }
  const start = mobileMove('move-in', ports())
  const { data } = await (await start(request({ date }))).json()
  async function render(params) {
    return renderToStaticMarkup(await signupPage({searchParams: Promise.resolve(params)}))
  }
  const page = await render({ inflytt: data.date })
  assert.match(page, new RegExp('id="calculator-requested-start-date"[^>]+value="' + date + '"'))
  for (const params of [{ inflytt: '2021-01-01' }, { inflytt: [date, date] }, { inflytt: date, offer: globalThis.__moveOffer.offer_reference }]) {
    assert.ok(!(await render(params)).includes('id="calculator-requested-start-date"'))
  }
})
