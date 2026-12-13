import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { GRIDEX_API_CONTRACT_VERSION } from '../lib/ops/contract.ts'

const resources = [
  ['sites', 'facility_reference', 'id'],
  ['legal-acceptances', 'acceptance_reference', 'id'],
  ['powers-of-attorney', 'power_of_attorney_reference', 'id'],
  ['notifications', 'notification_reference', 'id'],
]
const routes = Object.fromEntries(await Promise.all(resources.map(async ([resource]) =>
  [resource, (await import('../app/api/web/customer/' + resource + '/route.ts')).GET],
)))
const encryptedCursor = 'code+/= two'
const opsOrigin = 'https://ops-fixture.example.invalid'
const firstCustomer = '11111111-1111-4111-8111-111111111111'
const nextCustomer = '22222222-2222-4222-8222-222222222222'
const profiles = new Map([
  [firstCustomer, { customer_number: 'test-customer-A', external_customer_id: 'synthetic-external-A' }],
  [nextCustomer, { customer_number: 'test-customer-B', external_customer_id: 'synthetic-external-B' }],
])
const originalFetch = globalThis.fetch
const env = {
  VERCEL_ENV: 'development',
  GRIDEX_API_KEY: 'synthetic-unit-test-only',
  GRIDEX_OPS_API_URL: opsOrigin + '/api/v1',
  GRIDEX_OPS_STAGING_ALLOWED_ORIGINS: opsOrigin,
  GRIDEX_CUSTOMER_MESSAGES_ENABLED: 'false',
  GRIDEX_CUSTOMER_ASSERTION_PRIVATE_KEY: '',
}
const originalEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
let activeCustomer
let snapshotVersion
let repeatPage
let calls
let profilesRead

function reference(resource, page, subject = firstCustomer) {
  return resource.replaceAll('-', '_') + '_' + (subject === firstCustomer ? 'a' : 'b') +
    (page === 2 ? 'b'.repeat(23) : 'a'.repeat(23))
}

function pageCursor(subject) {
  return encryptedCursor + (subject === firstCustomer ? '' : '_B')
}

function webRequest(resource, query = {}) {
  const request = new URL('https://web-fixture.example.invalid/api/web/customer/' + resource)
  request.search = query instanceof URLSearchParams ? query : new URLSearchParams(query)
  return new Request(request)
}

beforeEach(() => {
  Object.assign(process.env, env)
  activeCustomer = firstCustomer
  snapshotVersion = GRIDEX_API_CONTRACT_VERSION
  repeatPage = false
  calls = []
  profilesRead = []
  globalThis.__paginationAuth = {
    auth: { getUser: async () => ({ data: { user: activeCustomer ?
      { id: activeCustomer, email: 'fixture@example.invalid', email_confirmed_at: '2026-01-01' } : null } }) },
    from: table => {
      assert.equal(table, 'customer_profiles')
      return { select: () => ({ eq: (column, user) => {
        assert.equal(column, 'user_id')
        assert.equal(user, activeCustomer)
        profilesRead.push(user)
        return { maybeSingle: async () => ({ data: profiles.get(user), error: null }) }
      } }) }
    },
  }
  globalThis.fetch = async (input, init) => {
    const url = new URL(input)
    assert.equal(url.origin, opsOrigin)
    assert.equal(init?.method ?? 'GET', 'GET')
    const resource = url.pathname.split('/').at(-1)
    const rowSpec = resources.find(([key]) => key === resource)
    assert.ok(rowSpec)
    const requestHeaders = new Headers(init.headers)
    assert.equal(requestHeaders.get('x-gridex-customer-portal-user-id'), activeCustomer)
    assert.equal(requestHeaders.get('x-gridex-auth-user-id'), activeCustomer)
    assert.equal(requestHeaders.get('x-gridex-customer-number'), profiles.get(activeCustomer).customer_number)
    assert.equal(requestHeaders.get('x-gridex-external-customer-id'), profiles.get(activeCustomer).external_customer_id)
    const cursor = url.searchParams.get('cursor')
    calls.push({ resource, cursor, limit: url.searchParams.get('limit'), subject: activeCustomer,
      prefer: requestHeaders.get('Prefer'),
      splitFee: requestHeaders.get('X-Gridex-Contract-Pricing') })
    assert.ok(cursor === null || cursor === pageCursor(activeCustomer))
    const page = cursor ? 2 : 1
    const row = { [rowSpec[1]]: reference(resource, page, activeCustomer), title: 'Syntetisk post', address: { street: 'Testvägen 1' },
      status: 'active', event_type: 'customer.opened_document', notification_type: 'customer_message' }
    const metadata = { limit: Number(url.searchParams.get('limit') ?? 50), offset: 0, returned: 1,
      has_more: page === 1 || repeatPage, next_cursor: page === 1 || repeatPage ? pageCursor(activeCustomer) : null }
    return Response.json({
      data: resource === 'sites' ? { sites: [row], metering_points: [] } : [row],
      ...(snapshotVersion === GRIDEX_API_CONTRACT_VERSION ? {
        page: resource === 'sites' ? { sites: metadata } : metadata,
      } : {}),
      request_id: 'fixture-page-' + page,
      contract_schema_version: snapshotVersion,
    }, { headers: { 'X-Gridex-Contract-Version': snapshotVersion } })
  }
})

after(() => {
  globalThis.fetch = originalFetch
  delete globalThis.__paginationAuth
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function requestList(resource, query) {
  const response = await routes[resource](webRequest(resource, query))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  return response.json()
}

for (const [resource, , browserReference] of resources) {
  test(resource + ' projects both canonical pages and forwards an opaque cursor under the same verified customer', async () => {
    const limit = ['legal-acceptances', 'powers-of-attorney'].includes(resource) ? { limit: '1' } : {}
    const first = await requestList(resource, limit)
    const second = await requestList(resource, { ...limit, cursor: encryptedCursor })
    assert.deepEqual({ ids: [first.data[0]?.[browserReference], second.data[0]?.[browserReference]],
      pages: [first.page, second.page], calls: calls.map(({ subject, cursor, limit }) => ({ subject, cursor, limit })) }, {
      ids: [reference(resource, 1), reference(resource, 2)],
      pages: [{ hasMore: true, nextCursor: encryptedCursor }, { hasMore: false, nextCursor: null }],
      calls: [{ subject: firstCustomer, cursor: null, limit: limit.limit ?? null },
        { subject: firstCustomer, cursor: encryptedCursor, limit: limit.limit ?? null }],
    })
    assert.deepEqual(profilesRead, [firstCustomer, firstCustomer])
    assert.equal(first.authoritative, true)
    assert.equal(first.read_only, false)
    assert.equal(first.data_freshness, 'live')
  })

  if (resource !== 'notifications') {
    test(resource + ' keeps the first page readable when supported OPS profile 2026-10-04.1 omits page', async () => {
      snapshotVersion = '2026-10-04.1'
      const first = await requestList(resource)
      assert.equal(first.data[0]?.[browserReference], reference(resource, 1))
      assert.ok(!Object.hasOwn(first, 'page'))
    })
    test(resource + ' preserves the existing response boundary for unsupported OPS profile 2026-10-02.3', async () => {
      snapshotVersion = '2026-10-02.3'
      const response = await routes[resource](webRequest(resource))
      assert.equal(response.status, 502)
      assert.equal((await response.json()).error.code, 'canonical_response_schema_invalid')
    })
    test(resource + ' rejects duplicate or empty cursors and account selector query before OPS', async () => {
      const badQueries = ['cursor=', 'cursor=x&cursor=y', 'customerId=synthetic-fixture', 'cursor=' + 'x'.repeat(2049)]
      if (['legal-acceptances', 'powers-of-attorney'].includes(resource)) badQueries.push('limit=0', 'limit=101', 'limit=1&limit=2', 'limit=1.5')
      for (const query of badQueries) {
        const response = await routes[resource](webRequest(resource, new URLSearchParams(query)))
        assert.equal(response.status, 400, query)
        assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
      }
      assert.deepEqual(calls, [])
    })
  }
}

test('sites continuation remains on the current verified customer after an ordinary account switch', async () => {
  await requestList('sites')
  activeCustomer = nextCustomer
  const first = await requestList('sites')
  const page = await requestList('sites', { cursor: first.page?.nextCursor ?? pageCursor(nextCustomer) })
  assert.equal(page.data[0].id, reference('sites', 2, nextCustomer))
  assert.deepEqual(profilesRead, [firstCustomer, nextCustomer, nextCustomer])
  assert.deepEqual(calls.map(({ subject }) => subject), [firstCustomer, nextCustomer, nextCustomer])
})

test('sites blocks known incomplete paging rather than returning the same continuation again', async () => {
  const first = await requestList('sites')
  repeatPage = true
  const response = await routes.sites(webRequest('sites', { cursor: first.page?.nextCursor ?? encryptedCursor }))
  assert.equal(response.status, 503)
})

test('without a verified portal session continuation never reaches OPS', async () => {
  activeCustomer = null
  const response = await routes.sites(webRequest('sites', { cursor: encryptedCursor }))
  assert.equal(response.status, 401)
  assert.deepEqual(calls, [])
})
