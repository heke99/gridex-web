import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { beforeEach, test } from 'node:test'
import { POST } from '../app/api/support/callback/route.ts'

const body = {
  code: randomUUID(), operation: randomUUID(), name: ' Test ', requested: true,
  channel: 'phone', contact: '+46 70-000 00 01', website: '',
}
const post = (values = {}, origin = 'https://gridex.se') => POST(new Request('https://gridex.se/api/support/callback', {
  method: 'POST', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify({ ...body, ...values }),
}))
let calls, error, allowed
beforeEach(() => {
  calls = []
  error = null
  allowed = true
  globalThis.__publicSupport = {
    rate: async () => ({ allowed }),
    rpc: async (name, args) => {
      calls.push({ name, args })
      return { data: error ? null : randomUUID(), error }
    },
  }
})

test('callbacks require a deliberate request, one valid contact channel and a code, never a caller-supplied attribution', async () => {
  for (const change of [
    { name: ' ' }, { name: 'x'.repeat(121) }, { requested: false }, { requested: undefined }, { operation: 'x' },
    { code: 'not-a-code' }, { channel: 'sms' }, { contact: '' }, { contact: '123' }, { contact: '123x456789' },
    { channel: 'email', contact: 'wrong@' }, { website: 'spam' }, { company: 'Exempel' }, { referral_person: 'Other' },
  ]) assert.equal((await post(change)).status, 400)
  assert.equal((await post({}, 'https://other.invalid')).status, 403)
  assert.equal((await post({ name: 'x'.repeat(5000) })).status, 413)
  assert.equal(calls.length, 0)
})

test('both channels submit only the normalized fields and return no private data', async () => {
  const response = await post()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.match(response.headers.get('cache-control'), /no-store/)
  await post()
  assert.deepEqual(calls[0], calls[1])
  assert.deepEqual(calls[0], { name: 'gridex_create_callback_v1', args: {
    p_code: body.code, p_operation: body.operation, p_name: 'Test', p_phone: '+46700000001', p_email: null,
  } })
  await post({ channel: 'email', contact: ' TEST@example.invalid ', operation: randomUUID() })
  assert.equal(calls[2].args.p_email, 'test@example.invalid')
  assert.equal(calls[2].args.p_phone, null)
})

test('rate limit, paused link, conflicting retry and database errors do not report success', async () => {
  allowed = false
  assert.equal((await post()).status, 429)
  assert.equal(calls.length, 0)
  allowed = true
  for (const [message, status] of [['referral_unavailable', 410], ['idempotency_conflict', 409], ['internal database details', 503]]) {
    error = { message }
    const response = await post()
    assert.equal(response.status, status)
    assert.doesNotMatch(await response.text(), /internal database details|"ok":true/)
  }
})
test('unavailable limiter returns 503 and does not queue', async () => {
  globalThis.__publicSupport.rate = async () => ({ allowed:false, source:'unavailable', resetAt:Date.now()+3000 })
  const response = await post()
  assert.equal(response.status,503)
  assert.ok(Number(response.headers.get('retry-after')) > 0)
  assert.equal(calls.length,0)
})
