import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { processCustomerPush } from '../lib/mobile/pushDelivery.ts';
import { pushMessageReference, parsePushRegistration } from '../packages/mobile-foundation/src/customerPush.ts';

const token = index => `ExponentPushToken[${String(index).padStart(24, 'a')}]`;
const now = Date.parse('2026-12-08T12:00:00Z');
const reference = id => `notification_web_${String(id).padStart(32, '0')}`;
const job = (id, patch = {}) => ({ id, claim: `claim-${id}`, token: token(id), ticket: null, attempts: 1, reference: reference(id), ...patch });

test('only generic notifications leave the server and provider receipts stay separate from inbox reads', async () => {
  const outcomes = [];
  const sending = [job(1), job(2), job(3)];
  const report = await processCustomerPush({ seed: async () => 3, claim: async receipts => receipts ? [job(4, { token: null, ticket: 'ticket-old' })] : sending,
    finish: async (job, result) => outcomes.push([job.id, result]), signal: new AbortController().signal, now: () => now, accessToken: 'synthetic-expo-key',
    send: async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-expo-key');
      const body = JSON.parse(init.body);
      if (url === 'https://exp.host/--/api/v2/push/getReceipts') {
        assert.deepEqual(body, { ids: ['ticket-old'] });
        return Response.json({ data: { 'ticket-old': { status: 'ok' } } });
      }
      assert.equal(url, 'https://exp.host/--/api/v2/push/send');
      assert.deepEqual(body, sending.map(({ token, reference }) => ({ to: token, channelId: 'gridex-meddelanden', title: 'Gridex El',
        body: 'Du har ett nytt meddelande i Mina sidor.', data: { kind: 'gridex_customer_inbox', schema: 1, reference } })));
      return Response.json({ data: [
        { status: 'ok', id: 'ticket-fresh' }, { status: 'error', details: { error: 'DeviceNotRegistered' } },
        { status: 'error', details: { error: 'MessageRateExceeded' } },
      ] });
    },
  });
  assert.deepEqual(outcomes, [
    [4, { state: 'handed_off' }], [1, { state: 'ticketed', ticket: 'ticket-fresh', next: now + 900_000 }],
    [2, { state: 'failed', deactivate: true }], [3, { state: 'queued', next: now + 60_000 }],
  ]);
  assert.deepEqual(report, { seeded: 3, ticketed: 1, handed_off: 1, queued: 1, failed: 1, unknown: 0 });
});

test('a lost send response is ambiguous, while a provider throttle and a missing receipt can wait', async () => {
  const outcomes = [];
  const run = (send, receipt = false) => processCustomerPush({ seed: async () => 0,
    claim: async check => check === receipt ? [job(1, { ticket: receipt ? 'existing-ticket' : null })] : [],
    finish: async (_, outcome) => outcomes.push(outcome), send, signal: new AbortController().signal, now: () => now,
  });
  await run(async () => { throw Error('Synthetic connection lost after send'); });
  await run(async () => new Response(null, { status: 429, headers: { 'Retry-After': '250' } }));
  await run(async () => Response.json({ data: {} }), true);
  assert.deepEqual(outcomes, [{ state: 'unknown' }, { state: 'queued', next: now + 250_000 }, { state: 'ticketed', next: now + 300_000 }]);
});

test('only an exhausted capacity failure keeps its provider wait for manual retry', async () => {
  const outcomes = [];
  const run = async (send, attempts = 5) => processCustomerPush({ seed: async () => 0,
    claim: async receipts => receipts ? [] : [job(1, { attempts })],
    finish: async (_, outcome) => outcomes.push(outcome), send, signal: new AbortController().signal, now: () => now,
  });
  await run(async () => new Response(null, { status: 429, headers: { 'Retry-After': new Date(now + 1_800_000).toUTCString() } }));
  await run(async () => new Response(null, { status: 429, headers: { 'Retry-After': '90000' } }));
  await run(async () => new Response(null, { status: 429, headers: { 'Retry-After': '1200' } }), 6);
  await run(async () => { throw Error('Synthetic network interruption'); });
  assert.deepEqual(outcomes, [{ state: 'failed', capacityRetry: true, next: now + 1_800_000 },
    { state: 'failed' }, { state: 'failed' }, { state: 'unknown' }]);
});

test('only a typed inbox target and an opaque verified installation input are accepted', () => {
  const input = { installationId: '33333333-3333-4333-8333-333333333333', generation: 1, token: token(1), channel: 'preview', platform: 'ios' };
  assert.deepEqual(parsePushRegistration(input), input);
  assert.deepEqual(parsePushRegistration({ ...input, token: null }), { ...input, token: null });
  for (const bad of [{ ...input, generation: 0 }, { ...input, userId: 'foreign' }, { ...input, token: 'https://other.invalid' }, { ...input, channel: 'development' }]) {
    assert.equal(parsePushRegistration(bad), null);
  }
  assert.equal(pushMessageReference({ kind: 'gridex_customer_inbox', schema: 1, reference: reference(1) }), reference(1));
  assert.equal(pushMessageReference({ kind: 'open_url', url: 'https://foreign.invalid' }), null);
  assert.equal(pushMessageReference({ kind: 'gridex_customer_inbox', schema: 2, reference: reference(1) }), null);
});

test('SQL fences consent changes, missing acknowledgements and withdrawal from pending push work', async t => {
  const db = new PGlite(); t.after(() => db.close());
  const customer = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const devices = [3,4,5].map(n => `${n}`.repeat(8) + `-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${`${n}`.repeat(12)}`);
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
    create table public.customer_profiles(user_id uuid primary key, customer_number text, external_customer_id text, onboarding_state text not null);
    insert into auth.users values ('${customer}',now()),('${other}',now());
    insert into customer_profiles values ('${customer}','A','alpha','verified'),('${other}','B','beta','verified');
    ${await readFile(new URL('../supabase/migrations/20261208211000_web_customer_messages.sql', import.meta.url), 'utf8')}
    ${await readFile(new URL('../supabase/migrations/20261208212500_web_customer_push.sql', import.meta.url), 'utf8')}
    ${await readFile(new URL('../supabase/migrations/20261209205500_web_push_capacity_retry.sql', import.meta.url), 'utf8')}`);
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const register = (id, user, generation, value) => one('select gridex_set_push_installation($1,$2,$3,$4,$5,$6) as accepted', [id,user,generation,value,'preview','ios']);
  for (const [index, id] of devices.entries()) assert.equal((await register(id, customer, 1, token(index))).accepted, true);
  async function publish(push) {
    const { id } = await one(`select gridex_create_customer_message($1,'Syntetisk','Syntetisk text','test','A','invoice','invoice-fixture',null,null,$2) as id`, [customer,push]);
    await one('select gridex_publish_customer_message($1,$2,1,1)', [id,customer]);
    assert.equal((await one('select * from gridex_deliver_customer_messages()')).delivered, 1);
    return id;
  }
  await publish(false);
  assert.equal((await one('select gridex_seed_push_jobs() as count')).count, 0);
  const published = await publish(true);
  assert.equal((await one('select gridex_seed_push_jobs() as count')).count, 3);
  assert.equal((await one('select gridex_seed_push_jobs() as count')).count, 0);
  assert.equal((await register(devices[0], other, 2, null)).accepted, true);
  assert.equal((await register(devices[0], customer, 1, token(0))).accepted, false);
  assert.equal((await db.query("select * from gridex_claim_push_jobs(false,20,'store')")).rows.length, 0);
  const { rows } = await db.query("select * from gridex_claim_push_jobs(false,20,'preview')");
  assert.equal(rows.length, 2);
  assert.equal(rows.some(row => row.token === token(0)), false);
  const claimed = rows.find(row => row.token === token(1));
  const recipient = await one('select id from web_customer_message_recipients where message_id=$1', [published]);
  assert.equal(claimed.reference, 'notification_web_' + recipient.id.replaceAll('-', ''));
  assert.deepEqual(await one('select * from gridex_customer_push_target($1,$2)', [customer,recipient.id]),
    { target_type: 'invoice', target_reference: 'invoice-fixture' });
  assert.equal(await one('select * from gridex_customer_push_target($1,$2)', [other,recipient.id]), undefined);
  assert.equal((await one('select gridex_finish_push_job($1,$2,$3,$4,now()) as done', [claimed.id,claimed.claim,'ticketed','expo-fixture-ticket'])).done, true);
  assert.equal((await one('select gridex_finish_push_job($1,$2,$3) as done', [claimed.id,claimed.claim,'failed'])).done, false);
  await db.query("update public.web_push_jobs set lease_until=now()-interval '1 second' where state='sending'");
  const receipt = await one('select * from gridex_claim_push_jobs(true)');
  assert.equal(receipt.token, null);
  assert.equal(receipt.ticket, 'expo-fixture-ticket');
  assert.equal((await register(devices[1], customer, 2, token(22))).accepted, true);
  await one('select gridex_finish_push_job($1,$2,$3,null,null,true)', [receipt.id,receipt.claim,'failed']);
  assert.equal((await one('select expo_token from web_push_installations where id=$1', [devices[1]])).expo_token, token(22));
  assert.deepEqual(await one('select * from gridex_push_message_status($1)', [published]), { waiting: 0, ticketed: 0, handed_off_ios: 0,
    handed_off_android: 0, failed: 1, skipped: 1, unknown: 1, oldest_waiting_at: null, next_attempt_at: null });
  const withdrawn = await publish(true);
  await one('select gridex_seed_push_jobs()');
  await one('select gridex_withdraw_customer_message($1,$2)', [withdrawn,customer]);
  assert.equal((await db.query('select * from gridex_claim_push_jobs(false)')).rows.length, 0);
  assert.equal((await one("select has_function_privilege('authenticated','gridex_claim_push_jobs(boolean,integer,text)','execute') as allowed")).allowed, false);

  const capacityMessage = await publish(true);
  await one('select gridex_seed_push_jobs()');
  const candidates = (await db.query("select * from gridex_claim_push_jobs(false,20,'preview')")).rows;
  assert.equal(candidates.length, 2);
  const [limited, unknown] = candidates;
  await db.query('update web_push_jobs set attempts=5 where id=$1', [limited.id]);
  assert.equal((await one("select gridex_finish_push_capacity_failure($1,$2,now()+interval '35 minutes') as done", [limited.id, unknown.claim])).done, false);
  assert.equal((await one("select gridex_finish_push_capacity_failure($1,$2,now()+interval '35 minutes') as done", [limited.id, limited.claim])).done, true);
  await one("select gridex_finish_push_job($1,$2,'unknown')", [unknown.id, unknown.claim]);
  const retryStatus = () => one("select * from gridex_push_capacity_retry_status($1,'preview')", [capacityMessage]);
  const queue = (channel = 'preview') => one('select gridex_queue_push_capacity_retry($1,$2,$3) as count', [capacityMessage,channel,other]);
  assert.equal((await retryStatus()).ready, 0);
  assert.ok(await retryStatus().then(result => result.waiting_until));
  assert.equal((await queue()).count, 0);
  await db.query('update web_push_jobs set next_at=now() where id=$1', [limited.id]);
  assert.equal((await queue('store')).count, 0);
  assert.equal((await retryStatus()).ready, 1);
  assert.equal((await queue()).count, 1);
  assert.equal((await queue()).count, 0);
  const attempt = await one("select * from gridex_claim_push_jobs(false,20,'preview')");
  assert.equal(attempt.id, limited.id);
  assert.equal(attempt.attempts, 6);
  assert.deepEqual(await one('select state, manual_retry_by from web_push_jobs where id=$1', [limited.id]), { state: 'sending', manual_retry_by: other });
  await one("select gridex_finish_push_job($1,$2,'failed')", [attempt.id, attempt.claim]);
  assert.deepEqual(await retryStatus(), { ready: 0, waiting_until: null });
  assert.equal((await queue()).count, 0);
  assert.equal((await one('select state from web_push_jobs where id=$1', [unknown.id])).state, 'unknown');
  const revokedMessage = await publish(true);
  await one('select gridex_seed_push_jobs()');
  const revoked = await one("select * from gridex_claim_push_jobs(false,20,'preview')");
  await db.query('update web_push_jobs set attempts=5 where id=$1', [revoked.id]);
  await one('select gridex_finish_push_capacity_failure($1,$2,now())', [revoked.id, revoked.claim]);
  assert.equal((await one("select ready from gridex_push_capacity_retry_status($1,'preview')", [revokedMessage])).ready, 1);
  await one('select gridex_withdraw_customer_message($1,$2)', [revokedMessage, customer]);
  assert.equal((await one("select gridex_queue_push_capacity_retry($1,'preview',$2) as count", [revokedMessage, other])).count, 0);
  assert.equal((await one("select has_function_privilege('authenticated','gridex_queue_push_capacity_retry(uuid,text,uuid)','execute') as allowed")).allowed, false);
});
