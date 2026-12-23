import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('local support notes are private, atomic and safe to replay', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const admin = '11111111-1111-4111-8111-111111111111'
  const support = '66666666-6666-4666-8666-666666666666'
  const pricing = '77777777-7777-4777-8777-777777777777'
  const platform = '88888888-8888-4888-8888-888888888888'
  const owner = '22222222-2222-4222-8222-222222222222'
  const ticket = '33333333-3333-4333-8333-333333333333'
  const first = '44444444-4444-4444-8444-444444444444'
  const second = '55555555-5555-4555-8555-555555555555'
  await db.exec(`create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
    $$select nullif(current_setting('request.jwt.sub', true), '')::uuid$$;
    create function public.gridex_my_has_permission_v1(text) returns boolean language sql stable as
    $$select (auth.uid() = '${admin}' and $1 = 'support_tickets.manage')
       or (auth.uid() in ('${pricing}', '${platform}', '${support}') and $1 = 'admin.access')
       or (auth.uid() = '${support}' and $1 = 'support.access')$$;
    create table public.user_roles(user_id uuid,role text,company_id uuid,is_active boolean,status text);
    insert into public.user_roles values ('${platform}','super_admin',null,true,'active'), ('${pricing}','admin',null,false,'inactive');
    create type public.gridex_ticket_status as enum ('open', 'waiting_on_internal', 'waiting_on_customer', 'resolved', 'closed');
    create type public.gridex_message_sender_type as enum ('agent', 'customer');
    create table public.customer_support_tickets(id uuid primary key, user_id uuid, assigned_user_id uuid,
      status public.gridex_ticket_status not null, updated_at timestamptz);
    create table public.customer_support_messages(id uuid primary key, ticket_id uuid references customer_support_tickets,
      sender_user_id uuid, sender_type public.gridex_message_sender_type, body text, is_internal_note boolean not null default false);
    grant usage on schema auth to authenticated;
    grant select,update on public.customer_support_tickets to authenticated;
    alter table public.customer_support_tickets enable row level security;
    create policy customer_support_tickets_owner_all on public.customer_support_tickets using (user_id=auth.uid());
    create policy customer_support_tickets_admin_select on public.customer_support_tickets for select using (true);
    create policy customer_support_tickets_admin_update on public.customer_support_tickets for update using (true);
    create policy customer_support_messages_admin_insert on public.customer_support_messages for insert with check (true);
    grant select,insert on public.customer_support_messages to authenticated;
    alter table public.customer_support_messages enable row level security;
    create policy customer_support_messages_owner_select on public.customer_support_messages for select using (true);
    create policy customer_support_messages_owner_insert on public.customer_support_messages for insert with check (true);
    create policy customer_support_messages_admin_select on public.customer_support_messages for select using
      (public.gridex_my_has_permission_v1('support_tickets.manage'));
    insert into public.customer_support_tickets values ('${ticket}','${owner}',null,'open',now());
    create function public.test_reject_status() returns trigger language plpgsql as
    $$begin raise exception 'synthetic status failure'; end$$;
    create trigger reject_status before update on public.customer_support_tickets
      for each row execute function public.test_reject_status();
    ${await readFile(new URL('../supabase/migrations/20261208215500_web_local_support_notes.sql', import.meta.url), 'utf8')}
    ${await readFile(new URL('../supabase/migrations/20261223223000_web_staff_support_access.sql', import.meta.url), 'utf8')}`)
  const as = async (role, user) => {
    await db.exec(`set role ${role}`)
    await db.query(`select set_config('request.jwt.sub', $1, false)`, [user])
  }
  async function save(operation, body) {
    const { rows } = await db.query('select gridex_save_local_support_note($1,$2,$3) as receipt', [ticket, operation, body])
    return rows[0].receipt
  }

  await as('authenticated', admin)
  await assert.rejects(save(first, 'Testanteckning'), /synthetic status failure/)
  assert.deepEqual((await db.query('select * from customer_support_messages')).rows, [])
  await db.exec('reset role; drop trigger reject_status on public.customer_support_tickets')
  await as('authenticated', admin)
  assert.deepEqual(await Promise.all([save(first, 'Testanteckning'), save(first, 'Testanteckning')]), [first, first])
  await assert.rejects(save(first, 'Annan anteckning'), /already used/)
  assert.deepEqual((await db.query('select id, is_internal_note from customer_support_messages')).rows, [{ id: first, is_internal_note: true }])
  assert.deepEqual((await db.query('select status,assigned_user_id from customer_support_tickets')).rows,
    [{ status: 'waiting_on_internal', assigned_user_id: admin }])

  for (const actor of [support, platform]) {
    await as('authenticated', actor)
    assert.deepEqual((await db.query('select id from customer_support_messages')).rows, [{ id: first }])
    assert.equal((await db.query('update customer_support_tickets set status=status returning id')).rows.length, 1)
  }
  await as('authenticated', pricing)
  assert.deepEqual((await db.query('select id from customer_support_messages')).rows, [])
  assert.deepEqual((await db.query('update customer_support_tickets set status=status returning id')).rows, [])
  await assert.rejects(save(second, 'Saknar supportbehörighet'), /Missing support permission/)

  await as('authenticated', owner)
  assert.deepEqual((await db.query('select * from customer_support_messages')).rows, [])
  await assert.rejects(save(second, 'Försök utan behörighet'), /Missing support permission/)
  await assert.rejects(db.query(`insert into customer_support_messages values ($1,$2,$3,'agent','Imitation',true)`, [second, ticket, owner]), /row-level security/)
  await db.query(`insert into customer_support_messages values ($1,$2,$3,'customer','Kundtext',false)`, [second, ticket, owner])
  assert.deepEqual((await db.query('select id from customer_support_messages')).rows, [{ id: second }])
})
