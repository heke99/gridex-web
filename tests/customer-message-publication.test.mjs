import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createCustomerMessageDraft, publishCustomerMessage, withdrawCustomerMessage } from '../app/admin/customer-messages/actions.ts';
import { GET as deliver } from '../app/api/internal/customer-portal/messages/process/route.ts';
import { GET as listWeb } from '../app/api/web/customer/notifications/route.ts';
import { POST as readWeb } from '../app/api/web/customer/notifications/read/route.ts';
import { GET as listMobile } from '../app/api/mobile/customer/notifications/route.ts';
import { POST as readMobile } from '../app/api/mobile/customer/notifications/read/route.ts';

const migration = new URL('../supabase/migrations/20261208211000_web_customer_messages.sql', import.meta.url);
const pushMigration = new URL('../supabase/migrations/20261208212500_web_customer_push.sql', import.meta.url);
const groupsMigration = new URL('../supabase/migrations/20261209204500_web_customer_message_groups.sql', import.meta.url);
const admin = '11111111-1111-4111-8111-111111111111';
const customerA = '22222222-2222-4222-8222-222222222222';
const customerB = '33333333-3333-4333-8333-333333333333';
const customerC = '44444444-4444-4444-8444-444444444444';
const origin = 'https://gridex.fixture.invalid';
const secret = 'synthetic-customer-message-worker';
const tokenA = 'synthetic-session-for-account-a';
const tokenB = 'synthetic-session-for-account-b';

test('admin test publication is visible once in both inboxes with one stable read receipt', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
    create table public.permissions(permission text primary key, description text not null);
    create table public.customer_profiles(user_id uuid primary key references auth.users(id) on delete cascade,
      customer_number text, external_customer_id text, onboarding_state text not null, email text);
    insert into auth.users values ('${customerA}', now()), ('${customerB}', now()), ('${customerC}', now());
    insert into public.customer_profiles values
      ('${customerA}', 'A-TEST', 'alpha-fixture', 'verified', 'a@example.invalid'),
      ('${customerB}', 'B-TEST', 'beta-fixture', 'verified', 'b@example.invalid'),
      ('${customerC}', 'C-TEST', 'gamma-fixture', 'verified', 'c@example.invalid');
    ${await readFile(migration, 'utf8')}
    ${await readFile(pushMigration, 'utf8')}
    ${await readFile(groupsMigration, 'utf8')}`);

  assert.equal((await db.query("select count(*)::int as n from public.permissions where permission='customer_messages.withdraw'")).rows[0].n, 1);

  const procedures = {
    gridex_create_customer_message: ['p_actor','p_title','p_body','p_audience','p_recipient_number','p_target_type','p_target_reference','p_send_at','p_expires_at'],
    gridex_create_customer_message_group: ['p_actor','p_title','p_body','p_recipient_numbers','p_send_at','p_expires_at','p_push_requested'],
    gridex_publish_customer_message: ['p_id','p_actor','p_revision','p_recipient_count'],
    gridex_withdraw_customer_message: ['p_id','p_actor'],
    gridex_customer_message_page: ['p_user','p_before','p_before_id','p_limit'],
    gridex_read_customer_message: ['p_user','p_recipient'],
    gridex_deliver_customer_messages: [],
  };
  function rpc(name, payload = {}) {
    const values = procedures[name].map(key => payload[key] ?? null);
    const args = values.map((_, i) => `$${i + 1}`).join(',');
    const table = name === 'gridex_customer_message_page' || name === 'gridex_deliver_customer_messages';
    const promise = db.query(`select ${table ? `* from public.${name}(${args})` : `public.${name}(${args}) as result`}`, values).then(result => ({
      data: table ? result.rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value])))
        : result.rows[0].result instanceof Date ? result.rows[0].result.toISOString() : result.rows[0].result,
      error: null,
    }), error => {
      if (name === 'gridex_create_customer_message_group' && error.code !== '22023') throw error;
      return { data: null, error };
    });
    return Object.assign(promise, { returns: () => promise, single: async () => {
      const { data, error } = await promise;
      return { data: data?.[0], error };
    } });
  }
  function from(table) {
    let filter;
    assert.ok(['web_customer_messages', 'customer_profiles'].includes(table));
    return {
      select() { return this; }, eq(column, value) { filter = [column, value]; return this; },
      async maybeSingle() {
        assert.equal(filter[0], table === 'customer_profiles' ? 'user_id' : 'id');
        const { rows } = await db.query(`select * from public.${table} where ${filter[0]} = $1`, [filter[1]]);
        return { data: rows[0], error: null };
      },
    };
  }
  const user = id => ({ id, email: 'account@example.invalid', email_confirmed_at: '2026-01-01T10:00:00Z' });
  const auth = id => ({ getUser: async token => ({ data: { user: user(token === tokenB ? customerB : token === tokenA ? customerA : id) }, error: null }) });
  const fixture = {
    admin: { userId: admin, roles: [], permissions: ['customer_messages.draft','customer_messages.publish_one','customer_messages.publish_bulk'] },
    webCustomer: customerA,
    webClient: () => ({ from, auth: auth(fixture.webCustomer) }),
  };
  globalThis.__customerMessagesFixture = fixture;
  let upstream = 0, upstreamUnavailable = false;
  globalThis.__mobileReadFixture = {
    createClient: (_url, key) => key === 'synthetic-service-key' ? { rpc, from } : { from, auth: auth(customerA) },
    resource: async () => { upstream++; if (upstreamUnavailable) throw Error('Synthetic OPS downtime'); return { data: [] }; },
    readNotification: async () => { throw Error('A local receipt never uses OPS'); },
  };
  const settings = { GRIDEX_CUSTOMER_MESSAGES_ENABLED: 'true', GRIDEX_CUSTOMER_PUSH_ENABLED: 'false', GRIDEX_MOBILE_API_ENABLED: 'true', GRIDEX_MOBILE_CONFIG_ENABLED: 'false',
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon-key', CUSTOMER_PORTAL_OUTBOX_CRON_SECRET: secret };
  for (const [key, value] of Object.entries(settings)) {
    const before = process.env[key]; process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }

  const form = fields => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.set(key, value); return data; };
  const draftFields = { title: 'Provmeddelande', body: 'Enbart syntetisk kundpost.', recipient: 'A-TEST', audience: 'test',
    target_type: 'invoice', target_reference: 'invoice-fixture' };
  let bulkId;
  await assert.rejects(() => createCustomerMessageDraft(form({ ...draftFields, recipient: '', audience: 'all_linked', target_type: '', target_reference: '' })), error => {
    bulkId = error.message.match(/draft=([\da-f-]+)/)?.[1]; return Boolean(bulkId);
  });
  fixture.admin.permissions = ['customer_messages.draft','customer_messages.publish_one'];
  await assert.rejects(() => publishCustomerMessage(form({ id: bulkId, revision: '1', recipient_count: '2' })), /Behörighet/);
  let messageId;
  await assert.rejects(() => createCustomerMessageDraft(form(draftFields)), error => {
    messageId = error.message.match(/REDIRECT:\/admin\/customer-messages\?draft=([\da-f-]+)/)?.[1];
    return Boolean(messageId);
  });
  const draft = await db.query('select published_at, recipient_count from public.web_customer_messages where id = $1', [messageId]);
  assert.deepEqual(draft.rows, [{ published_at: null, recipient_count: 1 }]);
  const publishFields = { id: messageId, revision: '1', recipient_count: '1' };
  await assert.rejects(() => publishCustomerMessage(form({ ...publishFields, recipient_count: '9' })), /error=conflict/);
  for (let replay = 0; replay < 2; replay++) await assert.rejects(() => publishCustomerMessage(form(publishFields)), /status=scheduled/);

  const cron = auth => new Request(`${origin}/api/internal/customer-portal/messages/process`, { headers: { Authorization: `Bearer ${auth}` } });
  assert.equal((await deliver(cron('wrong'))).status, 401);
  const batches = await Promise.all([deliver(cron(secret)), deliver(cron(secret))].map(async result => (await (await result).json()).data));
  assert.deepEqual(batches.map(batch => batch.delivered).sort(), [0, 1]);
  assert.equal(batches.reduce((count, batch) => count + batch.processed, 0), 1);
  const webReq = (suffix = '', fields = {}) => new Request(`${origin}/api/web/customer/notifications${suffix}`, fields);
  const mobileReq = (suffix = '', token = tokenA, fields = {}) => new Request(`${origin}/api/mobile/customer/notifications${suffix}`, {
    ...fields, headers: { Authorization: `Bearer ${token}`, ...fields.headers },
  });
  upstreamUnavailable = true;
  const web = await (await listWeb(webReq())).json();
  const native = await (await listMobile(mobileReq())).json();
  upstreamUnavailable = false;
  const webMessage = web.data[0], nativeMessage = native.data.notifications[0];
  assert.equal(upstream, 0);
  assert.equal(webMessage.title, 'Provmeddelande');
  assert.equal(webMessage.link_href, '/app-lank/faktura/invoice-fixture');
  assert.deepEqual([nativeMessage.reference, nativeMessage.title, nativeMessage.message, nativeMessage.entityId, nativeMessage.createdAt],
    [webMessage.id, webMessage.title, webMessage.body, 'invoice-fixture', webMessage.created_at]);
  assert.equal(native.page.nextCursor, web.page.nextCursor);
  assert.deepEqual((await (await listWeb(webReq(`?cursor=${encodeURIComponent(web.page.nextCursor)}`))).json()).page, { hasMore: false, nextCursor: null });

  const browserRead = () => webReq('/read', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ notification_ids: [webMessage.id], client_operation_id: 'synthetic-read-operation' }) });
  const nativeRead = token => mobileReq('/read', token, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'synthetic-native-read' },
    body: JSON.stringify({ reference: webMessage.id }) });
  fixture.webCustomer = customerB;
  assert.equal((await (await listWeb(webReq())).json()).data.length, 0);
  assert.equal((await (await listMobile(mobileReq('', tokenB))).json()).data.notifications.length, 0);
  assert.equal((await readWeb(browserRead())).status, 404);
  assert.equal((await readMobile(nativeRead(tokenB))).status, 404);
  fixture.webCustomer = customerA;
  const actual = await (await readWeb(browserRead())).json();
  assert.equal(actual.localSynced, true);
  assert.deepEqual(actual.receipt.notificationIds, [webMessage.id]);
  assert.equal((await (await readMobile(nativeRead(tokenA))).json()).data.readAt, actual.receipt.readAt);
  assert.equal((await (await listMobile(mobileReq())).json()).data.notifications[0].readAt, actual.receipt.readAt);
  await assert.rejects(() => withdrawCustomerMessage(form({ id: messageId })), /Behörighet/);
  fixture.admin.permissions = ['customer_messages.withdraw'];
  for (let replay = 0; replay < 2; replay++) await assert.rejects(() => withdrawCustomerMessage(form({ id: messageId })), /status=withdrawn/);
  assert.deepEqual((await (await listWeb(webReq())).json()).data, []);

  fixture.admin.permissions = ['customer_messages.draft','customer_messages.publish_one'];
  const groupFields = { title: 'Provinformation', body: 'Syntetisk gruppavisering.', audience: 'group', recipient_numbers: ' A-TEST\r\nB-TEST\nA-TEST ' };
  await assert.rejects(() => createCustomerMessageDraft(form({ ...groupFields, target_type: 'invoice', target_reference: 'private-invoice' })), /error=invalid/);
  await assert.rejects(() => createCustomerMessageDraft(form({ ...groupFields, recipient_numbers: 'A-TEST\nUNKNOWN' })), /error=recipient/);
  await db.query("update public.customer_profiles set customer_number = 'A-TEST' where user_id = $1", [customerC]);
  await assert.rejects(() => createCustomerMessageDraft(form({ ...groupFields, recipient_numbers: 'A-TEST\nUNKNOWN' })), /error=recipient/);
  await db.query("update public.customer_profiles set customer_number = 'C-TEST' where user_id = $1", [customerC]);
  let groupId;
  await assert.rejects(() => createCustomerMessageDraft(form(groupFields)), error => {
    groupId = error.message.match(/draft=([\da-f-]+)/)?.[1]; return Boolean(groupId);
  });
  assert.deepEqual((await db.query(`select user_id, customer_number from public.web_customer_message_recipients
    where message_id=$1 order by customer_number`, [groupId])).rows, [{ user_id: customerA, customer_number: 'A-TEST' }, { user_id: customerB, customer_number: 'B-TEST' }]);
  const groupPublish = form({ id: groupId, revision: '1', recipient_count: '2' });
  await assert.rejects(() => publishCustomerMessage(groupPublish), /Behörighet/);
  fixture.admin.permissions = ['customer_messages.publish_bulk'];
  await db.query("update public.customer_profiles set external_customer_id = 'different' where user_id = $1", [customerA]);
  await assert.rejects(() => publishCustomerMessage(groupPublish), /error=conflict/);
  await db.query("update public.customer_profiles set external_customer_id = 'alpha-fixture' where user_id = $1", [customerA]);
  await assert.rejects(() => publishCustomerMessage(groupPublish), /status=scheduled/);
  const output = await (await deliver(cron(secret))).json();
  assert.equal(output.data.delivered, 2);
  assert.equal((await (await listWeb(webReq())).json()).data[0].title, groupFields.title);
  assert.equal((await (await listMobile(mobileReq('', tokenB))).json()).data.notifications[0].title, groupFields.title);
  assert.deepEqual((await db.query('select * from gridex_customer_message_page($1)', [customerC])).rows, []);
  fixture.admin.permissions = ['customer_messages.withdraw'];
  await assert.rejects(() => withdrawCustomerMessage(form({ id: groupId })), /status=withdrawn/);
  assert.deepEqual((await (await listWeb(webReq())).json()).data, []);
  assert.deepEqual((await (await listMobile(mobileReq('', tokenB))).json()).data.notifications, []);
});

test('publication retains audience limits, scheduling, revocation and access boundaries in SQL', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
    create table public.customer_profiles(user_id uuid primary key references auth.users(id) on delete cascade,
      customer_number text, external_customer_id text, onboarding_state text not null);
    insert into auth.users values ('${customerA}', now()), ('${customerB}', now());
    insert into public.customer_profiles values ('${customerA}','ACCOUNT','alpha','verified'), ('${customerB}','ACCOUNT','beta','verified');
    ${await readFile(migration, 'utf8')}`);
  for (const role of ['anon', 'authenticated']) {
    const { rows } = await db.query(`select has_table_privilege($1,'web_customer_message_recipients','select') as can_read,
      has_function_privilege($1,'gridex_read_customer_message(uuid,uuid)','execute') as can_call`, [role]);
    assert.deepEqual(rows[0], { can_read: false, can_call: false });
  }
  const create = (kind, customer, target, time) => db.query(`select gridex_create_customer_message($1,'Fixture','Synthetic',
    $2,$3,$4,$5,$6,null) as id`, [admin, kind, customer, target && 'invoice', target, time]);
  await assert.rejects(() => create('single', 'ACCOUNT', null, null), /uniquely/);
  await assert.rejects(() => create('all_linked', null, 'owned-by-one-customer', null), /check constraint/);
  const result = await create('all_linked', null, null, new Date(Date.now() + 120_000).toISOString());
  const id = result.rows[0].id;
  assert.equal((await db.query('select gridex_publish_customer_message($1,$2,1,2) as ok', [id, admin])).rows[0].ok, true);
  assert.deepEqual((await db.query('select * from gridex_deliver_customer_messages()')).rows[0], { processed: 0, delivered: 0, skipped: 0 });
  await db.query("update public.web_customer_messages set send_at = now() where id = $1", [id]);
  await db.query("update public.customer_profiles set external_customer_id = 'replacement' where user_id = $1", [customerB]);
  assert.deepEqual((await db.query('select * from gridex_deliver_customer_messages()')).rows[0], { processed: 2, delivered: 1, skipped: 1 });
  assert.deepEqual((await db.query('select * from gridex_customer_message_delivery_status($1)', [id])).rows[0],
    { waiting: 0, delivered: 1, skipped: 1, read: 0 });
  assert.equal((await db.query('select * from gridex_customer_message_page($1)', [customerA])).rows.length, 1);
  assert.equal((await db.query('select * from gridex_customer_message_page($1)', [customerB])).rows.length, 0);
  await db.query("update public.customer_profiles set onboarding_state = 'pending' where user_id = $1", [customerA]);
  assert.equal((await db.query('select * from gridex_customer_message_page($1)', [customerA])).rows.length, 0);
});

test('message groups register withdrawal on the name/key catalog without changing existing definitions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const groups = await readFile(groupsMigration, 'utf8');
  const registration = groups.slice(groups.indexOf('-- Register a permission definition'), groups.lastIndexOf('commit;'));
  await db.exec(`create table public.permissions(
    id uuid primary key default gen_random_uuid(), name text not null unique,
    key text, description text, created_at timestamptz default now());
    create unique index permissions_key_unique_idx on public.permissions(key) where key is not null;
    insert into public.permissions(name,key) values ('Existing', 'customer_messages.read');
    ${registration}
    update public.permissions set description='Preserve' where key='customer_messages.withdraw';
    ${registration}`);
  assert.deepEqual((await db.query('select name,key,description from public.permissions order by key')).rows, [
    { name: 'Existing', key: 'customer_messages.read', description: null },
    { name: 'customer_messages.withdraw', key: 'customer_messages.withdraw', description: 'Preserve' },
  ]);
  await db.exec("update public.permissions set key='different' where name='customer_messages.withdraw'");
  await assert.rejects(db.exec(registration), /Conflicting permission definition/);
});

test('the name/key catalog receives the missing mobile and message definitions without role grants', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const backfill = await readFile(new URL('../supabase/migrations/20261214131500_web_permission_catalog.sql', import.meta.url), 'utf8');
  const { customerMessagePermissions } = await import('../lib/admin/customerMessageAccess.ts');
  const { mobileConfigPermissions } = await import('../lib/admin/mobileConfigAccess.ts');
  await db.exec(`create table public.permissions(id uuid primary key default gen_random_uuid(), name text not null unique, key text, description text);
    create unique index permissions_key_unique_idx on public.permissions(key) where key is not null;
    create table public.role_permissions(role_id uuid, permission_id uuid);
    insert into public.permissions(name,key,description) values
      ('customer_messages.withdraw','customer_messages.withdraw','Existing'),
      ('Local alias','mobile_config.read','Local'),
      ('customer_messages.read',null,'Legacy');
    insert into role_permissions select gen_random_uuid(),id from permissions where name='Local alias';
    create temporary table original_links as select * from role_permissions;
    ${backfill}
    ${backfill}`);
  const result = await db.query('select coalesce(key,name) as code,description from permissions order by code');
  assert.deepEqual(result.rows.map(row => row.code), [...customerMessagePermissions, ...mobileConfigPermissions].sort());
  assert.equal(result.rows.find(row => row.code === 'mobile_config.read').description, 'Local');
  assert.equal(result.rows.find(row => row.code === 'customer_messages.read').description, 'Legacy');
  assert.deepEqual((await db.query('select * from role_permissions')).rows, (await db.query('select * from original_links')).rows);
  assert.equal((await db.query('select name from permissions join role_permissions on id=permission_id')).rows[0].name, 'Local alias');
  await db.exec("delete from permissions where key='mobile_config.publish'; update permissions set key='different' where name='customer_messages.publish_bulk'");
  await assert.rejects(db.exec(backfill), /Conflicting permission definition/);
  await db.exec('rollback');
  assert.equal((await db.query("select * from permissions where key='mobile_config.publish'")).rows.length, 0);
  await db.exec(`drop table permissions;
    create table permissions(permission text primary key, description text);
    insert into permissions values ('customer_messages.read','Legacy');
    ${backfill}`);
  assert.deepEqual((await db.query('select * from permissions')).rows, [{ permission: 'customer_messages.read', description: 'Legacy' }]);
});
