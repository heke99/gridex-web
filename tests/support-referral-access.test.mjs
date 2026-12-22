import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { StaffApiError } from '../lib/staff-api/client.ts'
import { isReferralAdmin } from '../apps/support/lib/referrals.ts'

import { sendCodeInvitation, partnerCallback } from '../apps/support/lib/referral-access.ts'
import { establishEmailSession } from '../apps/support/lib/password-recovery.ts'

const userId = randomUUID()
const localAuthUserId = randomUUID()
const admin = { user_id: userId, role_key: 'company_admin', status: 'active' }
const check = listUsers => isReferralAdmin({ userId, localAuthUserId, api: { listUsers } })

test('only active central administrators can grant QR access', async () => {
  for (const role_key of ['owner', 'company_admin', 'super_admin']) {
    assert.equal(await check(async () => ({ data: [{ ...admin, role_key }] })), true)
  }
  for (const actor of [
    { ...admin, role_key: 'customer_service_viewer' }, { ...admin, status: 'disabled' },
    { ...admin, user_id: localAuthUserId }, { ...admin, user_id: randomUUID() },
  ]) assert.equal(await check(async () => ({ data: [actor], pagination: { has_more: false } })), false)
  assert.equal(await check(async () => { throw new StaffApiError(403, 'staff_permission_denied') }), false)
  await assert.rejects(check(async () => { throw new StaffApiError(503, 'unavailable') }), { status: 503 })
})

test('directory paging finds the verified actor and checks the current role on every call', async () => {
  let allowed = true
  const listUsers = async ({ page, status }) => {
    assert.equal(status, 'active')
    return {
      data: page === 1 ? [{ ...admin, user_id: localAuthUserId }] : [{ ...admin, status: allowed ? 'active' : 'disabled' }],
      pagination: { page, has_more: page === 1, total: 101 },
    }
  }
  assert.equal(await check(listUsers), true)
  allowed = false
  assert.equal(await check(listUsers), false)
})

const address = 'partner@example.invalid'
const code = randomUUID()
const grant = randomUUID()
const operation = randomUUID()

function invitation({ existing, duplicate, stale, deliveryError } = {}) {
  const calls = []
  const user = { id: localAuthUserId, email: address }
  const database = {
    async rpc(name, args) {
      calls.push([name, args])
      if (name === 'gridex_claim_referral_access_v1') return { data: duplicate ? null : grant }
      if (name === 'gridex_support_existing_invitation_subject_v1') return { data: existing ? user.id : null }
      throw new Error('unexpected RPC')
    },
    auth: {
      admin: {
        async getUserById(id) { calls.push(['check', id]); return { data: { user } } },
        async inviteUserByEmail(email, options) {
          calls.push(['invite', email, options])
          return { data: { user }, error: deliveryError }
        },
      },
      async signInWithOtp(options) { calls.push(['login', options]); return { error: deliveryError } },
    },
    from(table) {
      assert.equal(table, 'support_referral_access')
      const filters = {}
      return {
        update(fields) { calls.push(['update', fields, filters]); return this },
        eq(key, value) { filters[key] = value; return this },
        select(fields) { assert.equal(fields, 'id'); return this },
        async maybeSingle() { return { data: stale ? null : { id: grant } } },
      }
    },
  }
  return {
    calls,
    async send(email = ' Partner@Example.invalid ', revision = 0) {
      const data = new FormData()
      data.set('email', email)
      data.set('idempotency_key', operation)
      return sendCodeInvitation(database, userId, code, revision, data)
    },
  }
}

test('partner delivery claims before sending, uses native invite or existing login and targets only the QR portal', async () => {
  assert.equal(partnerCallback, 'https://support123.gridex.se/auth/invitation?flow=qr')
  for (const existing of [false, true]) {
    const { send, calls } = invitation({ existing })
    assert.ok((await send()).success)
    assert.deepEqual(calls, [
      ['gridex_claim_referral_access_v1', { p_code: code, p_actor: userId, p_email: address, p_operation: operation, p_revision: 0 }],
      ['gridex_support_existing_invitation_subject_v1', { p_email: address }],
      ...(existing ? [
        ['check', localAuthUserId],
        ['login', { email: address, options: { emailRedirectTo: partnerCallback, shouldCreateUser: false } }],
      ] : [['invite', address, { redirectTo: partnerCallback, data: { full_name: null } }]]),
      ['update', { state: 'invited', user_id: localAuthUserId, revision: 2 },
        { id: grant, operation_id: operation, state: 'sending', revision: 1 }],
    ])
  }
})

test('malformed, duplicate, failed or concurrently revoked invitations never report success', async () => {
  const duplicate = invitation({ duplicate: true })
  assert.ok((await duplicate.send('a@')).error)
  assert.ok((await duplicate.send(address, -1)).error)
  assert.equal(duplicate.calls.length, 0)
  assert.ok((await duplicate.send()).error)
  assert.equal(duplicate.calls.length, 1)
  assert.ok((await invitation({ stale: true }).send()).error)
  for (const existing of [true, false]) {
    const failed = invitation({ existing, deliveryError: { message: 'private error' } })
    const response = await failed.send(address, 4)
    assert.ok(response.error)
    assert.doesNotMatch(response.error, /private error/)
    assert.deepEqual(failed.calls.at(-1), ['update', { state: 'failed', user_id: null, revision: 6 },
      { id: grant, operation_id: operation, state: 'sending', revision: 5 }])
  }
})

test('only a verified matching email session can be used to accept a partner invitation', async () => {
  const data = new FormData()
  const user = { id: localAuthUserId, email_confirmed_at: '2026-01-01T12:00:00Z' }
  let rotated = user
  let cleared = 0
  const deps = { authClient: async () => ({ auth: {
    getUser: async () => ({ data: { user } }),
    refreshSession: async () => ({ data: { session: { user: rotated }, user: rotated } }),
    signOut: async () => { cleared++ },
  } }) }
  data.set('code', 'test-only')
  assert.equal(await establishEmailSession(data, deps, 'partner'), null)
  data.set('access_token', 'test-only')
  data.set('refresh_token', 'test-only')
  assert.equal(await establishEmailSession(data, deps, 'partner'), null)
  data.delete('code')
  assert.equal(await establishEmailSession(data, deps, 'partner'), localAuthUserId)
  rotated = { ...user, id: randomUUID() }
  assert.equal(await establishEmailSession(data, deps, 'partner'), null)
  assert.equal(cleared, 1)
})
