import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { hasConfirmedProfileProjectionPending, submitCustomerProfileChange } from '../lib/customerPortal/profileChange.ts'
import { processPortalWriteOutbox } from '../lib/customerPortal/outbox.ts'
import { GET as listMoveOut, POST as submitMoveOut } from '../app/api/web/customer/move-out/route.ts'
import { OpsError } from '../lib/ops/errors.ts'
import { moveOutWebUrl } from '../apps/mobile/src/customerEndpoint.ts'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://offline-profile.example.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-local-profile-key'
const start = Date.parse('2026-12-09T12:00:00Z')
const userId = '11111111-1111-4111-8111-111111111111'
const identity = { userId, email: 'customer@example.invalid', customerNumber: 'TEST-1000', externalCustomerId: 'synthetic-customer-id' }

function fixture(t, now = start) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const jobs = []
  const profile = { user_id: userId, email: 'login@example.invalid', customer_number: identity.customerNumber,
    external_customer_id: identity.externalCustomerId, phone: '0700000000', updated_at: new Date(start).toISOString() }
  const f = { jobs, profile, offline: false, failAfterWrite: false, writes: [], reads: 0, applied: 0, onRead: null,
    canonical: { customer_number: identity.customerNumber, phone: profile.phone },
    advance: () => t.mock.timers.tick(3 * 60_000),
  }
  const priorMutations = new Map()

  class Query {
    constructor(table) {
      assert.ok(['customer_portal_write_outbox', 'customer_profiles'].includes(table))
      this.table = table
      this.filters = []
    }
    select() { return this }
    update(patch) { this.patch = patch; return this }
    eq(key, value) { this.filters.push(row => row[key] === value); return this }
    is(key, value) { this.filters.push(row => (row[key] ?? null) === value); return this }
    not(key, operation, value) {
      assert.equal(operation, 'is')
      this.filters.push(row => (key === 'payload->>operation_id' ? row.payload?.operation_id ?? null : row[key] ?? null) !== value)
      return this
    }
    in(key, values) { this.filters.push(row => values.includes(row[key])); return this }
    or(expression) {
      const match = /^and\(status\.in\.\(pending,failed\),next_attempt_at\.lte\.([^,]+)\),and\(status\.eq\.processing,last_attempt_at\.lt\.([^,]+)\)$/.exec(expression)
      assert.ok(match, expression)
      this.filters.push(row => (['pending', 'failed'].includes(row.status) && row.next_attempt_at <= match[1]) ||
        (row.status === 'processing' && row.last_attempt_at != null && row.last_attempt_at < match[2]))
      return this
    }
    order() { return this }
    limit(value) { this.maximum = value; return this }
    returns() { return this }
    maybeSingle() { this.single = true; return this }
    insert(row) {
      assert.equal(this.table, 'customer_portal_write_outbox')
      this.newRow = row
      return this
    }
    async execute() {
      if (f.offline) return { data: null, error: { code: '57014', message: 'Synthetic database outage' } }
      if (this.newRow) {
        if (jobs.some(job => job.idempotency_key === this.newRow.idempotency_key)) return { error: { code: '23505', message: 'duplicate' } }
        const newRow = { id: randomUUID(), attempt_count: 0, max_attempts: 10, ...structuredClone(this.newRow) }
        jobs.push(newRow)
        return { data: this.single ? structuredClone(newRow) : null, error: null }
      }
      const rows = (this.table === 'customer_profiles' ? [profile] : jobs).filter(row => this.filters.every(predicate => predicate(row)))
      const selected = this.maximum === undefined ? rows : rows.slice(0, this.maximum)
      for (const row of selected) {
        if (!this.patch) continue
        Object.assign(row, structuredClone(this.patch))
        if (this.table === 'customer_profiles') {
          row.updated_at = new Date(Date.parse(row.updated_at) + 1).toISOString()
          f.applied++
        }
      }
      return { data: this.single ? structuredClone(selected[0] ?? null) : structuredClone(selected), error: null }
    }
    then(resolve, reject) { return this.execute().then(resolve, reject) }
  }
  globalThis.__auditOutbox = {
    user: { id: userId }, identity,
    client: { from: table => new Query(table) },
    portalBundle: async actual => {
      assert.deepEqual(actual, identity)
      return { sites: [{ facility_reference: 'selected-facility' }], contracts: [{ contract_reference: 'selected-contract', facility_reference: 'selected-facility' }] }
    },
    submitMoveOut: input => f.onMoveOut(input),
    async submitProfile(input) {
      f.writes.push(input)
      const prior = priorMutations.get(input.idempotencyKey)
      if (prior) return prior
      assert.ok(jobs.some(job => job.user_id === userId && job.status === 'pending'), 'write starts after the repair intent is durable')
      const result = { ok: true, status: 'accepted', data: { profile_updated: true,
        completion_reference: `completion-${input.idempotencyKey}`, created_at: new Date().toISOString() } }
      priorMutations.set(input.idempotencyKey, result)
      f.canonical = { ...f.canonical, ...input.profile }
      if (f.failAfterWrite) f.offline = true
      return result
    },
    async readProfile(actual, resource, _reference, _query, signal) {
      assert.equal(resource, 'me')
      assert.deepEqual(actual, { userId, customerNumber: identity.customerNumber, externalCustomerId: identity.externalCustomerId })
      assert.ok(signal instanceof AbortSignal)
      f.reads++
      return { data: { profile: structuredClone(await (f.onRead?.() ?? f.canonical)) } }
    },
  }
  t.after(() => { delete globalThis.__auditOutbox })
  return f
}

function change(key, phone, source = 'gridex_web_profile_update_route') {
  return submitCustomerProfileChange({ identity, idempotencyKey: key, profile: { phone }, metadata: { source } })
}

test('a database outage after the OPS write leaves a durable read-only recovery', async t => {
  const f = fixture(t)
  f.offline = true
  await assert.rejects(change('unprepared-write', '0701111111'), /Synthetic database outage/)
  assert.equal(f.writes.length, 0)
  f.offline = false
  f.failAfterWrite = true
  assert.equal((await change('write-before-outage', '0701111111')).projectionPending, true)
  assert.equal(f.jobs.length, 1)
  assert.equal(f.jobs[0].profile_write_receipt, undefined)
  assert.deepEqual(f.jobs[0].payload, { fields: ['phone'] })
  assert.equal(f.jobs[0].identity.email, undefined)
  assert.equal(f.profile.phone, '0700000000')
  f.offline = false
  assert.equal((await processPortalWriteOutbox()).processed, 0)
  f.advance()
  assert.equal((await processPortalWriteOutbox()).completed, 1)
  assert.equal(f.profile.phone, '0701111111')
  assert.equal(f.profile.email, 'login@example.invalid')
  assert.equal(f.writes.length, 1)
})

test('a newer app update wins over a delayed web repair and a repeated request preserves its receipt', async t => {
  const f = fixture(t)
  f.onRead = () => ({ customer_number: identity.customerNumber, phone: '0700000000' })
  assert.equal((await change('web-first', '0701111111')).projectionPending, true)
  assert.equal(await hasConfirmedProfileProjectionPending(userId), true)
  assert.equal(f.profile.phone, '0700000000')
  f.onRead = null
  assert.equal((await change('app-second', '0702222222', 'gridex_mobile')).projectionPending, false)
  assert.equal(f.profile.phone, '0702222222')
  const receipt = structuredClone(f.jobs[0].profile_write_receipt)
  assert.equal((await change('web-first', '0701111111')).projectionPending, true)
  assert.equal(f.jobs.length, 2)
  assert.deepEqual(f.jobs[0].profile_write_receipt, receipt)
  f.advance()
  assert.equal((await processPortalWriteOutbox()).completed, 1)
  assert.equal(f.profile.phone, '0702222222')
  assert.equal(f.applied, 1)
  assert.equal(f.writes.length, 3, 'only explicit client calls reach the write endpoint')
  assert.equal(await hasConfirmedProfileProjectionPending(userId), false)
})

test('a repair refuses a stale local revision and a contradictory source identity', async t => {
  const f = fixture(t)
  f.onRead = () => {
    f.profile.updated_at = new Date(start + 25).toISOString()
    f.profile.phone = '0702222222'
    return f.canonical
  }
  assert.equal((await change('concurrent-local-change', '0701111111')).projectionPending, true)
  assert.equal(f.profile.phone, '0702222222')
  assert.equal(f.applied, 0)
  f.onRead = () => ({ customer_number: 'OTHER-CUSTOMER', phone: '0703333333' })
  f.advance()
  assert.equal((await processPortalWriteOutbox()).failed, 1)
  assert.equal(f.jobs[0].status, 'dead_letter')
  assert.equal(f.profile.phone, '0702222222')
  assert.equal(f.writes.length, 1)
})

test('the actual migration accepts a profile repair receipt while preserving the existing operation types', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create table customer_portal_write_outbox (
    operation_type text not null constraint customer_portal_write_outbox_operation_type_check check (operation_type in ('profile_update', 'privacy_request'))
  )`)
  await db.exec(`insert into customer_portal_write_outbox values ('profile_update'),('privacy_request')`)
  await db.exec(readFileSync(new URL('../supabase/migrations/20261209211000_web_profile_projection_jobs.sql', import.meta.url), 'utf8'))
  await db.query(`insert into customer_portal_write_outbox values ('profile_projection', $1::jsonb)`, [JSON.stringify({ completion_reference: 'synthetic' })])
  await assert.rejects(db.exec(`insert into customer_portal_write_outbox values ('privacy_request', '{}')`), { code: '23514' })
  assert.equal((await db.query('select operation_type from customer_portal_write_outbox')).rows.length, 3)
})

function moveRequest(operation, { date = '2026-12-09', facility = 'selected-facility', contract = 'selected-contract' } = {}) {
  return new Request('https://gridex.invalid/api/web/customer/move-out', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_operation_id: `move-out-v2:${operation}`, move_out: { facility_reference: facility,
      move_out_date: date, customer_contract_reference: contract } }),
  })
}

test('two tabs and a lost reply reconcile the same scoped move-out receipt after Swedish midnight', async t => {
  const f = fixture(t, Date.parse('2026-12-09T22:59:00Z'))
  const providerWrote = Promise.withResolvers()
  const responseLost = Promise.withResolvers()
  const outbound = []
  f.onMoveOut = async input => {
    outbound.push(input)
    assert.equal(f.jobs.length, 1, 'the intent exists before submission')
    assert.equal(f.jobs[0].status, 'processing')
    assert.deepEqual(input.identity, identity)
    if (outbound.length === 1) {
      providerWrote.resolve()
      await responseLost.promise
      throw new OpsError('Synthetic response loss', 503, { retry_after_seconds: 180 })
    }
    return { ok: true, status: 'submitted', data: { status: 'submitted', completion_reference: 'receipt-test',
      facility_reference: 'selected-facility', requested_move_out_date: '2026-12-09', contract_reference: 'selected-contract',
      submitted_at: '2026-12-09T22:59:00Z', replayed: true } }
  }
  const sent = submitMoveOut(moveRequest('tab-a'))
  await providerWrote.promise
  try {
    const overlap = await submitMoveOut(moveRequest('tab-b'))
    assert.equal((await overlap.json()).queued, true)
    assert.equal(outbound.length, 1)
  } finally { responseLost.resolve() }
  assert.equal((await (await sent).json()).queued, true)
  assert.equal((await (await listMoveOut()).json()).data[0].status, 'pending')
  t.mock.timers.tick(2 * 60_000)
  assert.equal((await processPortalWriteOutbox()).processed, 0, 'provider Retry-After is preserved')
  assert.equal((await (await submitMoveOut(moveRequest('reopened-after-midnight'))).json()).queued, true)
  assert.equal((await submitMoveOut(moveRequest('new-past-date', { date: '2026-12-08' }))).status, 400)
  f.advance()
  assert.equal((await processPortalWriteOutbox()).completed, 1)
  assert.deepEqual(outbound[0], outbound[1])
  const history = await listMoveOut()
  assert.equal(history.headers.get('cache-control'), 'private, no-store')
  const [done] = (await history.json()).data
  assert.equal(done.status, 'submitted')
  assert.equal(done.receipt.completion_reference, 'receipt-test')
  assert.equal(done.receipt.submitted_at, '2026-12-09T22:59:00Z')
  assert.equal((await (await submitMoveOut(moveRequest('another-device'))).json()).moveOutReceipt.completion_reference, 'receipt-test')
  assert.equal(outbound.length, 2)
  const foreign = '22222222-2222-4222-8222-222222222222'
  globalThis.__auditOutbox.user = { id: foreign }
  globalThis.__auditOutbox.identity = { ...identity, userId: foreign }
  assert.deepEqual((await (await listMoveOut()).json()).data, [])
  globalThis.__auditOutbox.user = null
  assert.equal((await listMoveOut()).status, 401)
})

test('move-out rejects foreign facilities and contracts before writing and distinguishes rejection from an unknown receipt', async t => {
  const f = fixture(t)
  let calls = 0
  f.onMoveOut = async () => {
    calls++
    return { ok: false, status: 'rejected', data: null }
  }
  assert.equal((await submitMoveOut(moveRequest('wrong-facility', { facility: 'foreign' }))).status, 409)
  assert.equal((await submitMoveOut(moveRequest('wrong-contract', { contract: 'foreign' }))).status, 409)
  assert.equal(f.jobs.length, 0)
  assert.equal(calls, 0)
  assert.equal((await submitMoveOut(moveRequest('rejected'))).status, 422)
  assert.equal((await (await listMoveOut()).json()).data[0].status, 'rejected')
  assert.equal((await submitMoveOut(moveRequest('rejected-other-tab'))).status, 422)
  assert.equal(calls, 1)
  f.onMoveOut = async () => ({ ok: true, status: 'submitted', data: { status: 'submitted', completion_reference: 'wrong-contract',
    facility_reference: 'selected-facility', requested_move_out_date: '2026-12-10', contract_reference: 'foreign' } })
  assert.equal((await (await submitMoveOut(moveRequest('wrong-receipt', { date: '2026-12-10' }))).json()).queued, true)
  f.advance()
  assert.equal((await processPortalWriteOutbox()).completed, 0)
  assert.equal(f.jobs[1].status, 'failed')
})

test('the move-out receipt migration limits receipt storage to completed move-out jobs and app handoffs select the same site', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec('create table customer_portal_write_outbox(operation_type text not null, status text not null)')
  await db.exec(readFileSync(new URL('../supabase/migrations/20261209213500_web_move_out_receipt.sql', import.meta.url), 'utf8'))
  await db.exec(`insert into customer_portal_write_outbox values ('move_out', 'completed', '{}'), ('customer_sync', 'completed', null)`)
  await assert.rejects(db.exec(`insert into customer_portal_write_outbox values ('move_out','pending','{}')`), { code: '23514' })
  await assert.rejects(db.exec(`insert into customer_portal_write_outbox values ('customer_sync','completed','{}')`), { code: '23514' })
  const url = new URL(moveOutWebUrl('https://gridex.invalid/', 'second-site?parameter=example'))
  assert.equal(url.pathname, '/dashboard')
  assert.equal(url.hash, '#flyttanmalan')
  assert.equal(url.searchParams.get('flytt'), 'second-site?parameter=example')
  assert.equal(url.searchParams.has('parameter'), false)
})
