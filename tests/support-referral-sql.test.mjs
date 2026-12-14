import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')

async function prepare(db) {
  const foundation = await migration('20260306_customer_portal_enterprise')
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.sub',true),'')::uuid$$;
    create table public.customer_contract_portal_links(id uuid primary key);
    ${foundation.slice(foundation.indexOf('DO $$'), foundation.indexOf('create table if not exists public.customer_profiles'))}
    ${foundation.slice(foundation.indexOf('create table if not exists public.customer_support_tickets'), foundation.indexOf('create table if not exists public.customer_notifications'))}
    grant select on public.customer_support_tickets, public.customer_support_messages to service_role;`)
  await db.exec(await migration('20260605_public_support_and_spot_api_fallback'))
  await db.exec(await migration('20261214223000_web_support_referral_codes'))
  await db.exec(await migration('20261214224500_web_support_referral_access'))
}

test('referral code lifecycle, attribution, idempotency and transaction rollback in PostgreSQL', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await prepare(db)
  const actor = randomUUID()
  const query = async (sql, args) => (await db.query(sql, args)).rows
  const create = async (company, person = '') => (await query(
    'select gridex_register_referral_v1($1, $2, $3) as code', [company, person, actor]))[0].code
  const callback = async (code, operation, phone = '0700000001', email = null) =>
    (await query('select gridex_create_callback_v1($1,$2,$3,$4,$5) as ticket', [operation, code, 'Test', phone, email]))[0].ticket
  const list = () => query('select company_name,referrer,inquiry_count::int as n,active from support_referral_summary order by referrer')
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`)
    await assert.rejects(create('Example'), /permission denied/)
    await assert.rejects(callback(randomUUID(), randomUUID()), /permission denied/)
    await assert.rejects(list(), /permission denied/)
    await assert.rejects(query('select * from support_referral_codes'), /permission denied/)
  }
  await db.exec('set role service_role')
  const a = await create('  Exempel  AB ', 'Butik A')
  const b = await create('Exempel AB', 'Butik B')
  assert.notEqual(a, b)
  assert.equal(await create('exempel ab', 'butik A'), a)
  await assert.rejects(create('   '), /check constraint/)
  await assert.rejects(query("update support_referral_codes set referrer = 'X'"), /permission denied/)
  await assert.rejects(callback(randomUUID(), randomUUID()), /referral_unavailable/)
  await assert.rejects(callback(a, randomUUID(), null), /invalid_callback/)
  await assert.rejects(callback(a, randomUUID(), '123'), /invalid_callback/)
  await assert.rejects(callback(a, randomUUID(), '0700000001', 'contact@example.invalid'), /invalid_callback/)

  const operation = randomUUID()
  const [first, retry] = await Promise.all([callback(a, operation), callback(a, operation)])
  assert.equal(first, retry)
  await assert.rejects(callback(b, operation), /idempotency_conflict/)
  await assert.rejects(callback(a, operation, '0700000002'), /idempotency_conflict/)
  await callback(b, randomUUID(), null, 'test@example.invalid')
  const rows = await query('select user_id, metadata, status from customer_support_tickets where id = $1', [first])
  assert.deepEqual(rows, [{ user_id: null, status: 'open', metadata: {
    source: 'public_kundservice_form', client_request_id: operation, referral_id: a,
    referral_company: 'Exempel AB', referral_person: 'Butik A',
    customer_name: 'Test', customer_phone: '0700000001', customer_email: null,
  } }])
  const pause = () => query('update support_referral_codes set active=false,revision=2,changed_at=now(),changed_by=$2 where id=$1 and active and revision=1 returning id', [a, actor])
  assert.deepEqual(await pause(), [{ id: a }])
  assert.deepEqual(await pause(), [])
  assert.equal(await create('Exempel AB', 'Butik A'), a)
  await assert.rejects(callback(a, randomUUID()), /referral_unavailable/)
  assert.equal(await callback(a, operation), first)
  assert.deepEqual(await list(), [
    { company_name: 'Exempel AB', referrer: 'Butik A', n: 1, active: false },
    { company_name: 'Exempel AB', referrer: 'Butik B', n: 1, active: true },
  ])
  await query('update support_referral_codes set active=true,revision=3 where id=$1', [a])
  assert.deepEqual(await pause(), [])
  await db.exec(`reset role;
    create function test_failure() returns trigger language plpgsql as $$begin raise exception 'test failure'; end$$;
    create trigger rollback_test before insert on customer_support_messages for each row execute function test_failure();
    set role service_role;`)
  const second = randomUUID()
  await assert.rejects(callback(a, second), /test failure/)
  assert.equal((await list())[0].n, 1)
  await db.exec('reset role; drop trigger rollback_test on customer_support_messages; set role service_role')
  await callback(a, second)
  assert.equal((await list())[0].n, 2)
  assert.equal((await query('select id from customer_support_messages')).length, 3)
})

test('invitation lifecycle exposes only explicitly assigned QR codes and counts to confirmed local users', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await prepare(db)
  const staff = randomUUID(), a = randomUUID(), b = randomUUID()
  const emailA = 'a@example.invalid', emailB = 'b@example.invalid'
  const query = async (sql, args) => (await db.query(sql, args)).rows
  const get = async (sql, args) => (await query('select ' + sql + ' as value', args))[0].value
  const asUser = async id => {
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.sub',$1,false)", [id])
  }
  const register = name => get("gridex_register_referral_v1($1,'Private label',$2)", [name, staff])
  const claim = (code, email, op, rev = 0) => get('gridex_claim_referral_access_v1($1,$2,$3,$4,$5)', [code, email, staff, op, rev])
  const accept = subject => get('gridex_accept_referral_access_v1($1)', [subject])
  const mine = () => query('select * from gridex_my_referral_codes_v1()')
  const deliver = (id, subject) => query("update support_referral_access set user_id=$1, state='invited',revision=revision+1 where id=$2 and state='sending' returning id", [subject, id])
  await query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now()), ($3,$4,null)', [a, emailA, b, emailB])
  await db.exec('set role service_role')
  const c1 = await register('A'), c2 = await register('B')
  const key = randomUUID()
  const grantA = await claim(c1, emailA, key)
  assert.ok(grantA)
  assert.equal(await claim(c1, emailA, key), null)
  assert.equal(await claim(c1, emailA, randomUUID()), null)
  await deliver(grantA, a)
  const grantB = await claim(c2, emailB, randomUUID())
  await deliver(grantB, b)
  await get("gridex_create_callback_v1($1,$2,'Personal data','0700000000',null)", [randomUUID(), c1])
  await db.exec('set role anon')
  await assert.rejects(mine(), /permission denied/)
  await asUser(a)
  assert.deepEqual(await mine(), [])
  await assert.rejects(query('select * from support_referral_managers'), /permission denied/)
  await assert.rejects(query('select * from support_referral_access'), /permission denied/)
  await assert.rejects(claim(c2, emailA, randomUUID()), /permission denied/)
  await assert.rejects(accept(a), /permission denied/)
  await db.exec('set role service_role')
  assert.equal(await accept(b), false)
  assert.equal(await accept(a), true)
  assert.equal(await claim(c1, emailA, randomUUID(), 3), null)
  await asUser(a)
  const expected = [{ id: c1, company_name: 'A', active: true, inquiry_count: 1 }]
  assert.deepEqual(await mine(), expected)
  await asUser(b)
  assert.deepEqual(await mine(), [])
  await db.exec("reset role; update auth.users set email_confirmed_at=now(); set role service_role")
  await query("update support_referral_access set changed_at=now()-interval '8 days' where id=$1", [grantB])
  assert.equal(await accept(b), false)
  assert.equal(await claim(c2, emailB, randomUUID(), 2), grantB)
  await deliver(grantB, b)
  assert.equal(await accept(b), true)
  await asUser(b)
  assert.deepEqual(await mine(), [{ id: c2, company_name: 'B', active: true, inquiry_count: 0 }])
  await db.exec('set role service_role')
  await query("update support_referral_access set state='revoked',revision=revision+1 where id=$1", [grantA])
  assert.equal(await accept(a), false)
  assert.equal(await claim(c1, emailA, randomUUID(), 3), null)
  await asUser(a)
  assert.deepEqual(await mine(), [])
  await db.exec('set role service_role')
  assert.equal(await claim(c1, emailA, randomUUID(), 4), grantA)
  await query("update support_referral_access set state='revoked',revision=revision+1 where id=$1", [grantA])
  assert.deepEqual(await deliver(grantA, a), [])
  assert.equal(await accept(a), false)
  await db.exec("reset role; update auth.users set email='new@example.invalid'")
  await asUser(b)
  assert.deepEqual(await mine(), [])
})
