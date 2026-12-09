import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'

const { customers, unlinked, secrets } = JSON.parse(await readFile(process.argv[2], 'utf8'))
const output = process.argv[3]
const resources = ['contracts', 'sites', 'invoices']
const origin = 'http://127.0.0.1:3100/api/mobile/customer'
const results = []
assert.equal(customers.length, 2)

async function read(path, token) {
  const response = await fetch(origin + path, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    redirect: 'error', signal: AbortSignal.timeout(60_000),
  })
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const text = await response.text()
  assert.ok(secrets.every(secret => !text.includes(secret)), 'Response contained a fixture credential')
  return { status: response.status, body: JSON.parse(text) }
}

function denied(response, status, code) {
  assert.equal(response.status, status)
  assert.equal(typeof response.body.error, 'string')
  assert.deepEqual(Object.keys(response.body).sort(), code ? ['code', 'error'] : ['error'])
  if (code) assert.equal(response.body.code, code)
  const text = JSON.stringify(response.body)
  for (const customer of customers) {
    for (const value of [...Object.values(customer.references), customer.number]) {
      assert.ok(!text.includes(value), 'Denial contained fixture customer data')
    }
  }
}

if (output === '--outage') {
  for (const customer of customers) {
    for (const resource of resources) denied(await read(`/${resource}`, customer.accessToken), 503)
  }
  console.log('PASS controlled OPS outage for both customers')
} else {
  assert.notEqual(customers[0].accessToken, customers[1].accessToken)
  for (const resource of resources) {
    const expected = customers.map(customer => customer.references[resource])
    assert.ok(expected.every(reference => typeof reference === 'string' && reference))
    assert.notEqual(expected[0], expected[1])
    for (const index of [0, 1, 0]) {
      const customer = customers[index]
      const { status, body } = await read(`/${resource}`, customer.accessToken)
      assert.equal(status, 200, `${resource}: customer ${customer.label}`)
      assert.deepEqual(body.data[resource].map(row => row.reference), [expected[index]])
      results.push({ scenario: `${customer.label}:${resource}`, status: 'PASS' })
    }
  }
  for (const [index, customer] of customers.entries()) {
    const foreign = customers[1 - index]
    const invoicePath = reference => `/invoices/${encodeURIComponent(reference)}`
    const own = await read(invoicePath(customer.references.invoices), customer.accessToken)
    assert.equal(own.status, 200)
    assert.equal(own.body.data.invoiceDetail[0].reference, customer.references.invoices)
    assert.equal(own.body.data.invoiceDetail[0].amount, customer.label === 'A' ? 111 : 222)
    denied(await read(invoicePath(foreign.references.invoices), customer.accessToken), 404, 'invoice_not_found')
    for (const resource of resources) {
      denied(await read(`/${resource}?${new URLSearchParams({ customerId: foreign.number })}`, customer.accessToken), 400)
    }
    results.push({ scenario: `${customer.label}:own-and-foreign-invoice`, status: 'PASS' })
  }
  for (const path of [...resources.map(resource => `/${resource}`), `/invoices/${encodeURIComponent(customers[0].references.invoices)}`]) {
    denied(await read(path, unlinked.accessToken), 409, 'customer_binding_required')
    denied(await read(path), 401)
    denied(await read(path, 'invalid-session-token-1234567890'), 401)
  }
  results.push({ scenario: 'unlinked-invalid-missing-session-and-override', status: 'PASS' })
  if (output) {
    await writeFile(output, JSON.stringify({
      opsCommit: process.env.GRIDEX_OPS_COMMIT ?? null,
      webCommit: process.env.GRIDEX_WEB_COMMIT ?? null,
      results,
    }, null, 2) + '\n')
  }
  console.log('PASS exact A/B/A ownership, invoice detail, denied foreign data, and session boundaries')
}
