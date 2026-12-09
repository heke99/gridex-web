import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { POST } from '../app/api/internal/customer-portal/notifications/reconcile/route.ts'

process.env.CUSTOMER_PORTAL_OUTBOX_CRON_SECRET = 'test-cron'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key'

function notification(id, customer = '1') {
  return {
    id: String(id),
    external_customer_id: customer,
    customer_number: customer,
    customer_email: id % 2 ? `User${customer}@example.test` : `user${customer}@example.test`,
    identity_resolution_attempt_count: 0,
  }
}

async function run(rows, { profile = () => [{ user_id: 'owner' }], failWrites = false } = {}) {
  const lookups = []
  const updates = []
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/customer_profiles')) {
      lookups.push(url.searchParams)
      const result = profile(url.searchParams)
      return Response.json(result ?? { message: 'Database unavailable' }, { status: result ? 200 : 503 })
    }
    assert.ok(url.pathname.endsWith('/customer_notifications'))
    if (init.method !== 'PATCH') return Response.json(rows)
    assert.equal(url.searchParams.get('identity_resolution_status'), 'eq.pending')
    assert.equal(url.searchParams.get('identity_resolution_attempt_count'), 'eq.0')
    assert.equal(url.searchParams.get('user_id'), 'is.null')
    const id = url.searchParams.get('id').slice(3)
    updates.push({ id, ...JSON.parse(init.body) })
    return failWrites
      ? Response.json({ message: 'Database unavailable' }, { status: 503 })
      : Response.json({ id })
  }
  try {
    const response = await POST(new Request('https://example.test/reconcile', {
      headers: { authorization: 'Bearer test-cron' },
    }))
    return { status: response.status, result: await response.json(), lookups, updates }
  } finally {
    globalThis.fetch = original
  }
}

test('four profile lookups for 100 repeated identities and 400 for 100 unique identities', async () => {
  for (const repeated of [true, false]) {
    const batch = await run(Array.from({ length: 100 }, (_, id) => notification(id, repeated ? '1' : String(id))))
    assert.equal(batch.status, 200)
    assert.equal(batch.result.resolved, 100)
    assert.equal(batch.lookups.length, repeated ? 4 : 400)
    assert.equal(batch.updates.length, 100)
  }
})

test('conflicting references and duplicate profiles remain ambiguous', async () => {
  const batch = await run([notification(1, '1'), notification(2, '2')], {
    profile: (params) => {
      if (params.get('email') === 'eq.user1@example.test') return [{ user_id: 'other' }]
      if (params.get('external_customer_id') === 'eq.2') return [{ user_id: 'owner' }, { user_id: 'other' }]
      return [{ user_id: 'owner' }]
    },
  })
  assert.equal(batch.result.ambiguous, 2)
  assert.ok(batch.updates.every((row) => row.user_id === undefined))
})

test('isolated lookup failure schedules retry and a shared identifier can be read again', async () => {
  let failures = 0
  const batch = await run([notification(1), notification(2)], {
    profile: (params) => params.has('external_customer_id') && failures++ === 0 ? null : [{ user_id: 'owner' }],
  })
  assert.equal(batch.status, 200)
  assert.equal(batch.result.status, 'partial')
  assert.equal(batch.result.retriesScheduled, 1)
  assert.equal(batch.result.failed, 1)
  assert.equal(batch.result.resolved, 1)
  assert.equal(batch.lookups.length, 5)
  assert.ok(Date.parse(batch.updates[0].identity_resolution_next_attempt_at) > Date.now())
  assert.equal(batch.updates[0].identity_resolution_attempt_count, 1)
  assert.equal(batch.updates[1].user_id, 'owner')
})

test('batch-wide database failure is reported even if retry writes also fail', async () => {
  const batch = await run([notification(1), notification(2)], { profile: () => null, failWrites: true })
  assert.equal(batch.status, 503)
  assert.equal(batch.result.status, 'failed')
  assert.equal(batch.result.failed, 2)
  assert.equal(batch.result.retriesScheduled, 0)
  assert.equal(batch.result.retryWriteFailures, 2)
})

test('review requires a signed matching source and a verified customer after a conflict is corrected', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const owner = '11111111-1111-4111-8111-111111111111'
  const other = '22222222-2222-4222-8222-222222222222'
  const notice = '33333333-3333-4333-8333-333333333333'
  const unverified = '44444444-4444-4444-8444-444444444444'
  const actor = '55555555-5555-4555-8555-555555555555'
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
    create table public.customer_profiles(user_id uuid primary key, external_customer_id text,
      customer_number text, contract_customer_ref text, email text, onboarding_state text);
    create table public.customer_notifications(id uuid primary key, user_id uuid references auth.users,
      external_customer_id text, customer_number text, customer_email text, ops_event_id text, metadata jsonb,
      identity_resolution_status text, identity_resolution_error text, identity_resolution_attempt_count integer,
      identity_resolution_last_attempt_at timestamptz, identity_resolution_next_attempt_at timestamptz,
      created_at timestamptz not null default now());
    create table public.ops_webhook_events(event_id text primary key, signature_valid boolean,
      notification_created boolean, external_customer_id text, organization_reference text);
    insert into auth.users values ('${owner}',now()),('${other}',now());
    insert into customer_profiles values ('${owner}','alpha','A',null,'owner@example.invalid','verified'),
      ('${other}','beta','B',null,'owner@example.invalid','verified');
    insert into ops_webhook_events values ('event-a',true,true,'alpha','organization-fixture'),
      ('event-b',false,true,'alpha','organization-fixture');
    insert into customer_notifications (id,user_id,external_customer_id,customer_number,customer_email,ops_event_id,metadata,
      identity_resolution_status,identity_resolution_error,identity_resolution_attempt_count,identity_resolution_last_attempt_at,identity_resolution_next_attempt_at) values
      ('${notice}',null,'alpha','A','Owner@example.invalid','event-a','{"organization_reference":"organization-fixture"}', 'ambiguous',null,1,now(),null),
      ('${unverified}',null,'alpha','A',null,'event-b','{"organization_reference":"organization-fixture"}', 'ambiguous',null,1,now(),null);
    ${await readFile(new URL('../supabase/migrations/20261208214000_web_customer_notification_review.sql', import.meta.url), 'utf8')}`)
  async function review(id, attempt, reference = 'alpha', by = actor) {
    const { rows } = await db.query('select gridex_review_customer_notification($1,$2,$3,$4) as status', [id, attempt, reference, by])
    return rows[0].status
  }
  await db.exec('set role authenticated')
  await assert.rejects(review(notice, 1), /permission denied/)
  await db.exec('reset role')
  assert.equal(await review(notice, 1, 'beta'), 'stale')
  assert.equal(await review(unverified, 1), 'unverified_source')
  assert.equal(await review(notice, 1), 'still_ambiguous')
  await db.query('update customer_profiles set email = $1 where user_id = $2', ['other@example.invalid', other])
  assert.equal(await review(notice, 1), 'still_ambiguous')
  await db.query('update auth.users set email_confirmed_at = null where id = $1', [owner])
  assert.equal(await review(notice, 2), 'still_ambiguous')
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [owner])
  assert.equal(await review(notice, 3), 'confirmed')
  assert.equal(await review(notice, 3), 'confirmed')
  assert.equal(await review(notice, 3, 'alpha', other), 'stale')
  assert.equal(await review(notice, 4), 'stale')
  assert.deepEqual((await db.query('select user_id,identity_resolution_status,identity_resolution_attempt_count from customer_notifications where id = $1', [notice])).rows,
    [{ user_id: owner, identity_resolution_status: 'resolved', identity_resolution_attempt_count: 4 }])
  assert.deepEqual((await db.query('select previous_attempt,actor_id,outcome from web_customer_notification_reviews where notification_id = $1 order by previous_attempt', [notice])).rows,
    [{ previous_attempt: 1, actor_id: actor, outcome: 'still_ambiguous' }, { previous_attempt: 2, actor_id: actor, outcome: 'still_ambiguous' },
      { previous_attempt: 3, actor_id: actor, outcome: 'confirmed' }])
  assert.equal((await db.query('select user_id from customer_notifications where id = $1', [unverified])).rows[0].user_id, null)
})
