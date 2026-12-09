import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('CIS decisions and signing email receipts persist atomically without changing completed signing', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const actor = '11111111-1111-4111-8111-111111111111';
  const order = '22222222-2222-4222-8222-222222222222';
  const original = '33333333-3333-4333-8333-333333333333';
  const second = '44444444-4444-4444-8444-444444444444';
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create type gridex_cis_action_status as enum ('queued','sent','waiting_for_cis','success','failed','cancelled','dead_letter');
    create type gridex_signup_order_status as enum ('waiting_for_cis','signature_email_sent','waiting_for_signature','signed','activation_pending','active','failed');
    create table customer_signup_orders(id uuid primary key, user_id uuid, agreement_id uuid, status gridex_signup_order_status,
      signing_status text not null, signing_email_last_sent_at timestamptz);
    create table cis_sync_actions(id uuid primary key default gen_random_uuid(), signup_order_id uuid, agreement_id uuid,
      user_id uuid, action_type text, status gridex_cis_action_status, provider_key text, idempotency_key text unique,
      request_payload jsonb not null default '{}', response_payload jsonb not null default '{}', next_retry_at timestamptz,
      last_error text, updated_at timestamptz default now());
    create table customer_agreement_events(user_id uuid, agreement_id uuid, signup_order_id uuid, event_type text,
      summary text check(summary <> 'Force event failure'), payload jsonb, source text, created_by uuid);
    create function gridex_apply_signup_order_status(uuid,gridex_signup_order_status,text,text,text,text,text,jsonb,bool)
    returns void language sql as $$ update customer_signup_orders set status = $2, signing_status = $2::text where id = $1 $$;
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261209214500_web_cis_action_decisions.sql', import.meta.url), 'utf8'));
  await db.query(`insert into customer_signup_orders(id,user_id,status,signing_status) values($1,$2,'waiting_for_signature','waiting_for_signature')`, [order, actor]);
  await db.query(`insert into cis_sync_actions(id,signup_order_id,user_id,action_type,status,provider_key,idempotency_key)
    values($1,$3,$4,'create_signup','failed','cis','original'),($2,$3,$4,'create_signup','success','cis','second')`, [original, second, order, actor]);
  const decide = async (id, operation, reason='Syntetiskt operatörsbeslut') =>
    (await db.query('select gridex_decide_cis_action_v1($1,$2,$3,$4) as result', [id, operation, actor, reason])).rows[0].result;
  const readOrder = async () => (await db.query('select * from customer_signup_orders where id=$1', [order])).rows[0];
  const readAction = async id => (await db.query('select * from cis_sync_actions where id=$1', [id])).rows[0];
  const delivery = async (id, status, ref) => (await db.query(`select gridex_record_cis_signing_email_v1($1,$2,$3,null,$4) as result`, [order, status, id, ref])).rows[0].result;

  await db.exec('set role authenticated');
  await assert.rejects(decide(original, 'retry'), /permission denied/);
  await db.exec('reset role');
  await assert.rejects(decide(second, 'cancel'), { code: '55000' });
  await db.query(`update cis_sync_actions set next_retry_at=now()+interval '1 hour' where id=$1`, [original]);
  await assert.rejects(decide(original, 'retry'), { code: '55000' });
  await db.query(`update cis_sync_actions set next_retry_at=null where id=$1`, [original]);
  await assert.rejects(decide(original, 'cancel', 'Force event failure'), /check constraint/);
  assert.equal((await readAction(original)).status, 'failed');
  await assert.rejects(decide(original, 'retry', 'Force event failure'), /check constraint/);
  assert.equal((await db.query('select count(*)::int as count from cis_sync_actions')).rows[0].count, 2);
  const [first, duplicate] = await Promise.all([decide(original, 'retry'), decide(original, 'retry')]);
  assert.deepEqual(first, duplicate);
  assert.notEqual(first.createdActionId, original);
  const decision = (await db.query(`select * from customer_agreement_events where event_type='cis_sync_retry_queued'`)).rows;
  assert.equal(decision.length, 1);
  assert.equal(decision[0].created_by, actor);
  assert.equal(decision[0].payload.previousStatus, 'failed');

  const resend = (await decide(second, 'resend_signature')).createdActionId;
  assert.equal((await readOrder()).cis_signing_email_status, 'queued');
  assert.equal((await readOrder()).status, 'waiting_for_signature');
  assert.equal((await readOrder()).signing_email_last_sent_at, null);
  assert.equal((await delivery(null, 'sent', 'unbound')).applied, false);
  const failed = await delivery(resend, 'failed', 'provider-failure');
  assert.equal(failed.applied, true);
  assert.equal((await readAction(resend)).status, 'failed');
  assert.equal((await readOrder()).signing_email_last_sent_at, null);
  const next = (await decide(resend, 'retry')).createdActionId;
  assert.notEqual(next, resend);
  assert.equal((await delivery(resend, 'sent', 'old')).applied, false);

  await db.query(`update customer_signup_orders set status='signed',signing_status='signed' where id=$1`, [order]);
  const sent = await delivery(next, 'sent', 'verified-sent');
  assert.deepEqual(sent, { applied: true, status: 'signed' });
  assert.ok((await readOrder()).signing_email_last_sent_at);
  assert.equal((await delivery(next, 'sent', 'verified-sent')).applied, false);
  assert.equal((await delivery(next, 'delivered', 'verified-delivery')).applied, true);
  assert.equal((await delivery(next, 'failed', 'late-failure')).applied, false);
  assert.equal((await readOrder()).status, 'signed');
  assert.equal((await readOrder()).signing_status, 'signed');
  assert.equal((await readOrder()).cis_signing_email_status, 'delivered');
  await assert.rejects(decide(original, 'resend_signature'), { code: '55000' });
  const late=(await db.query(`select gridex_apply_cis_order_status_v1($1,'waiting_for_signature','waiting_for_signature',null,null,null) as status`, [order])).rows[0];
  assert.equal(late.status, 'signed');
});
