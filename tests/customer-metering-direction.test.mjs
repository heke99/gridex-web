import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { GRIDEX_API_CONTRACT_VERSION as version } from '../lib/ops/contract.ts'

const ops = 'https://ops-fixture.example.invalid'
const web = 'https://web-fixture.example.invalid'
const subject = '11111111-1111-4111-8111-111111111111'
const user = { id: subject, email: 'fixture@example.invalid', email_confirmed_at: '2026-01-01' }
const profile = { customer_number: 'test-customer-A', external_customer_id: 'synthetic-external-A' }
const period = { from: '2026-09-01T00:00:00Z', to: '2026-10-01T00:00:00Z' }
const facilityId = '735123456789012345'
const directions = ['consumption', 'production', 'net_consumption', 'net_production']
const cursor = 'b3BhcXVlX21ldGVyaW5nX2N1cnNvcg'
const originalFetch = globalThis.fetch
const env = {
  VERCEL_ENV: 'development',
  GRIDEX_API_KEY: 'synthetic-unit-test-only',
  GRIDEX_OPS_API_URL: ops + '/api/v1',
  GRIDEX_OPS_STAGING_ALLOWED_ORIGINS: ops,
  GRIDEX_CUSTOMER_ASSERTION_PRIVATE_KEY: '',
}
const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
Object.assign(process.env, env)
const calls = []

globalThis.__meteringAuthFixture = {
  auth: { getUser: async () => ({ data: { user }, error: null }) },
  from(table) {
    assert.equal(table, 'customer_profiles')
    return { select: () => ({ eq: (column, id) => {
      assert.equal(column, 'user_id')
      assert.equal(id, subject)
      return { maybeSingle: async () => ({ data: profile, error: null }) }
    } }) }
  },
}

const meteringRow = (id, fields) => ({
  metering_value_reference: 'metering_value_' + id.repeat(32),
  period_start: '2026-09-15T00:00:00Z',
  period_end: '2026-09-15T01:00:00Z',
  quantity_kwh: 0,
  ...fields,
})

globalThis.fetch = async (target, init) => {
  const url = new URL(target instanceof Request ? target.url : target)
  const headers = new Headers(init?.headers ?? (target instanceof Request ? target.headers : undefined))
  assert.equal(url.origin, ops)
  assert.equal(url.pathname, '/api/v1/customer/metering-values')
  assert.equal(headers.get('x-gridex-customer-portal-user-id'), subject)
  assert.equal(headers.get('x-gridex-auth-user-id'), subject)
  assert.equal(headers.get('x-gridex-external-customer-id'), profile.external_customer_id)
  const query = Object.fromEntries(url.searchParams)
  calls.push(query)
  const { direction, cursor: pageCursor } = query
  const rows = direction
    ? [meteringRow(pageCursor ? 'b' : 'a', { direction, quantity_kwh: pageCursor ? 12 : 0 })]
    : [...directions.map((value, index) => meteringRow(String(index), { direction: value })),
      meteringRow('4'), meteringRow('5', { direction: null }), meteringRow('6', { direction: 'unknown-legacy' })]
  return Response.json({
    data: rows,
    page: { limit: direction ? 1 : 50, offset: 0, returned: rows.length, has_more: Boolean(direction && !pageCursor), next_cursor: direction && !pageCursor ? cursor : null },
    request_id: 'fixture-metering',
    contract_schema_version: version,
  }, { headers: { 'X-Gridex-Contract-Version': version } })
}

after(() => {
  globalThis.fetch = originalFetch
  delete globalThis.__meteringAuthFixture
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const { GET } = await import('../app/api/web/customer/metering-values/route.ts')
const request = query => new Request(web + '/api/web/customer/metering-values?' + query)

for (const direction of directions) {
  test('Web forwards both pages with the same period, facility and ' + direction, async () => {
    calls.length = 0
    const filters = { ...period, facility_id: facilityId, limit: '1', direction }
    const first = await GET(request(new URLSearchParams(filters)))
    const firstBody = await first.json()
    assert.equal(first.status, 200, JSON.stringify(firstBody))
    assert.deepEqual(firstBody.page, { hasMore: true, nextCursor: cursor })
    assert.deepEqual(firstBody.data.map(row => [row.direction, row.quantity_kwh]), [[direction, 0]])

    const next = { ...filters, cursor: firstBody.page.nextCursor }
    const second = await GET(request(new URLSearchParams(next)))
    const secondBody = await second.json()
    assert.equal(second.status, 200, JSON.stringify(secondBody))
    assert.deepEqual(secondBody.page, { hasMore: false, nextCursor: null })
    assert.deepEqual(secondBody.data.map(row => [row.direction, row.quantity_kwh]), [[direction, 12]])
    assert.notEqual(firstBody.data[0].id, secondBody.data[0].id)
    assert.deepEqual(calls, [filters, next])
  })
}

test('unfiltered Web rows retain each stored direction and represent missing direction as null', async () => {
  calls.length = 0
  const response = await GET(request(new URLSearchParams(period)))
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  assert.deepEqual(body.data.map(row => row.direction), [...directions, null, null, null])
  assert.deepEqual(calls, [period])
})

test('facility filters require 18 digits after separators have been removed', async () => {
  calls.length = 0
  for (const id of ['73512345678901234', '7351234567890123450', 'FAC-A', '73512345678901234A']) {
    assert.equal((await GET(request(new URLSearchParams({ facility_id: id })))).status, 400)
  }
  assert.deepEqual(calls, [])
  const formatted = '735 123-456 789 012 345'
  assert.equal((await GET(request(new URLSearchParams({ facility_id: formatted })))).status, 200)
  assert.equal(calls.length, 1)
})

test('Web rejects unknown or duplicate direction before making an OPS request', async () => {
  calls.length = 0
  for (const query of ['direction=import', 'direction=production&direction=production', 'direction=']) {
    const response = await GET(request(query))
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error.code, 'invalid_metering_query')
  }
  assert.deepEqual(calls, [])
})
