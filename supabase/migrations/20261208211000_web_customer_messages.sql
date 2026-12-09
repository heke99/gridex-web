begin;

create table public.web_customer_messages (
  id uuid primary key default gen_random_uuid(),
  revision integer not null default 1 check (revision > 0),
  title text not null check (length(btrim(title)) between 1 and 120),
  body text not null check (length(btrim(body)) between 1 and 4000),
  audience text not null check (audience in ('test', 'single', 'all_linked')),
  recipient_number text,
  target_type text,
  target_reference text,
  send_at timestamptz not null,
  expires_at timestamptz check (expires_at > send_at),
  recipient_count integer not null default 0 check (recipient_count >= 0),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  published_at timestamptz,
  published_by uuid,
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  check ((audience = 'all_linked' and recipient_number is null and target_type is null)
    or (audience <> 'all_linked' and recipient_number is not null and length(recipient_number) between 1 and 160)),
  check ((target_type is null and target_reference is null) or
    (target_type is not null and target_reference is not null and target_type in ('invoice', 'contract', 'support_case')
      and target_reference ~ '^[A-Za-z0-9_-]{1,240}$')),
  check ((published_at is null) = (published_by is null)),
  check ((withdrawn_at is null) = (withdrawn_by is null))
);

create table public.web_customer_message_recipients (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.web_customer_messages(id),
  user_id uuid not null references public.customer_profiles(user_id) on delete cascade,
  customer_number text,
  external_customer_id text,
  delivered_at timestamptz,
  skipped_at timestamptz,
  skip_reason text check (skip_reason in ('expired', 'binding_changed')),
  read_at timestamptz check (read_at is null or (delivered_at is not null and read_at >= delivered_at)),
  unique(message_id, user_id),
  check (customer_number is not null or external_customer_id is not null),
  check (delivered_at is null or skipped_at is null),
  check ((skipped_at is null) = (skip_reason is null))
);

create index web_customer_messages_queue on public.web_customer_messages(send_at, id)
  where published_at is not null and withdrawn_at is null;
create index web_customer_message_recipient_feed on public.web_customer_message_recipients(user_id, delivered_at desc, id desc)
  where delivered_at is not null;

alter table public.web_customer_messages enable row level security;
alter table public.web_customer_message_recipients enable row level security;
revoke all on public.web_customer_messages, public.web_customer_message_recipients from public, anon, authenticated;
grant select on public.web_customer_messages, public.web_customer_message_recipients to service_role;

create function public.gridex_create_customer_message(
  p_actor uuid, p_title text, p_body text, p_audience text, p_recipient_number text,
  p_target_type text, p_target_reference text, p_send_at timestamptz, p_expires_at timestamptz
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  draft uuid;
  recipients integer;
begin
  if p_expires_at <= now() then raise exception 'Expired message' using errcode = '22023'; end if;
  insert into public.web_customer_messages (created_by, title, body, audience, recipient_number, target_type, target_reference, send_at, expires_at)
  values (p_actor, btrim(p_title), btrim(p_body), p_audience, p_recipient_number, p_target_type, p_target_reference, coalesce(p_send_at, now()), p_expires_at)
  returning id into draft;

  insert into public.web_customer_message_recipients (message_id, user_id, customer_number, external_customer_id)
  select draft, c.user_id, nullif(btrim(c.customer_number), ''), nullif(btrim(c.external_customer_id), '')
  from public.customer_profiles c
  join auth.users u on u.id = c.user_id
  where c.onboarding_state = 'verified' and u.email_confirmed_at is not null
    and (nullif(btrim(c.customer_number), '') is not null or nullif(btrim(c.external_customer_id), '') is not null)
    and (p_audience = 'all_linked' or c.customer_number = p_recipient_number);

  get diagnostics recipients = row_count;
  if recipients = 0 or (p_audience <> 'all_linked' and recipients <> 1) then
    raise exception 'Recipient could not be resolved uniquely' using errcode = '22023';
  end if;
  update public.web_customer_messages set recipient_count = recipients where id = draft;
  return draft;
end;
$$;

create function public.gridex_publish_customer_message(p_id uuid, p_actor uuid, p_revision integer, p_recipient_count integer)
returns boolean language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  draft public.web_customer_messages%rowtype;
begin
  select * into draft from public.web_customer_messages where id = p_id for update;
  if not found or draft.withdrawn_at is not null or draft.revision is distinct from p_revision
    or draft.recipient_count is distinct from p_recipient_count then return false; end if;
  if draft.published_at is not null then return true; end if;
  if draft.expires_at <= now() or p_recipient_count <> (select count(*) from public.web_customer_message_recipients where message_id = p_id) then return false; end if;
  update public.web_customer_messages set published_at = now(), published_by = p_actor where id = p_id;
  return true;
end;
$$;

create function public.gridex_withdraw_customer_message(p_id uuid, p_actor uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  update public.web_customer_messages set withdrawn_at = now(), withdrawn_by = p_actor
  where id = p_id and withdrawn_at is null;
  return found;
end;
$$;

create function public.gridex_deliver_customer_messages(p_limit integer default 100)
returns table (processed integer, delivered integer, skipped integer)
language sql security definer set search_path = pg_catalog, public
as $$
  with due as materialized (
    select r.id, case
      when m.expires_at <= now() then 'expired'
      when c.onboarding_state is distinct from 'verified' or u.email_confirmed_at is null
        or r.customer_number is distinct from nullif(btrim(c.customer_number), '')
        or r.external_customer_id is distinct from nullif(btrim(c.external_customer_id), '') then 'binding_changed'
      else null end as reason
    from public.web_customer_messages m
    join public.web_customer_message_recipients r on r.message_id = m.id
    join public.customer_profiles c on c.user_id = r.user_id
    join auth.users u on u.id = c.user_id
    where m.published_at is not null and m.withdrawn_at is null and m.send_at <= now()
      and r.delivered_at is null and r.skipped_at is null
    order by m.send_at, m.id, r.user_id
    limit greatest(1, least(coalesce(p_limit, 100), 200))
    for update of r, m skip locked
  ), updated as (
    update public.web_customer_message_recipients r
    set delivered_at = case when due.reason is null then now() end,
        skipped_at = case when due.reason is not null then now() end,
        skip_reason = due.reason
    from due where r.id = due.id returning r.delivered_at, r.skipped_at
  )
  select count(*)::integer, count(delivered_at)::integer, count(skipped_at)::integer from updated;
$$;

create function public.gridex_customer_message_page(p_user uuid, p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 21)
returns table (id uuid, title text, message text, created_at timestamptz, read_at timestamptz, related_entity_type text, related_entity_id text)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select r.id, m.title, m.body, r.delivered_at, r.read_at, m.target_type, m.target_reference
  from public.web_customer_message_recipients r
  join public.web_customer_messages m on m.id = r.message_id
  join public.customer_profiles c on c.user_id = r.user_id
  join auth.users u on u.id = c.user_id
  where r.user_id = p_user and r.delivered_at is not null and m.withdrawn_at is null
    and (m.expires_at is null or m.expires_at > now())
    and c.onboarding_state = 'verified' and u.email_confirmed_at is not null
    and r.customer_number is not distinct from nullif(btrim(c.customer_number), '')
    and r.external_customer_id is not distinct from nullif(btrim(c.external_customer_id), '')
    and (p_before is null or (r.delivered_at, r.id) < (p_before, p_before_id))
  order by r.delivered_at desc, r.id desc
  limit greatest(1, least(coalesce(p_limit, 21), 101));
$$;

create function public.gridex_read_customer_message(p_user uuid, p_recipient uuid) returns timestamptz
language sql security definer set search_path = pg_catalog, public
as $$
  update public.web_customer_message_recipients r
  set read_at = coalesce(r.read_at, now())
  from public.web_customer_messages m, public.customer_profiles c join auth.users u on u.id = c.user_id
  where r.id = p_recipient and r.user_id = p_user and m.id = r.message_id and c.user_id = r.user_id
    and r.delivered_at is not null and m.withdrawn_at is null and (m.expires_at is null or m.expires_at > now())
    and c.onboarding_state = 'verified' and u.email_confirmed_at is not null
    and r.customer_number is not distinct from nullif(btrim(c.customer_number), '')
    and r.external_customer_id is not distinct from nullif(btrim(c.external_customer_id), '')
  returning r.read_at;
$$;

create function public.gridex_customer_message_delivery_status(p_id uuid)
returns table (waiting integer, delivered integer, skipped integer, read integer)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select (count(r.id) - count(r.delivered_at) - count(r.skipped_at))::integer,
    count(r.delivered_at)::integer,
    (count(r.skipped_at) + greatest(0, m.recipient_count - count(r.id)))::integer,
    count(r.read_at)::integer
  from public.web_customer_messages m
  left join public.web_customer_message_recipients r on r.message_id = m.id
  where m.id = p_id
  group by m.id;
$$;

revoke all on function public.gridex_create_customer_message(uuid,text,text,text,text,text,text,timestamptz,timestamptz),
  public.gridex_publish_customer_message(uuid,uuid,integer,integer), public.gridex_withdraw_customer_message(uuid,uuid),
  public.gridex_deliver_customer_messages(integer), public.gridex_customer_message_page(uuid,timestamptz,uuid,integer),
  public.gridex_read_customer_message(uuid,uuid), public.gridex_customer_message_delivery_status(uuid) from public, anon, authenticated;
grant execute on function public.gridex_create_customer_message(uuid,text,text,text,text,text,text,timestamptz,timestamptz),
  public.gridex_publish_customer_message(uuid,uuid,integer,integer), public.gridex_withdraw_customer_message(uuid,uuid),
  public.gridex_deliver_customer_messages(integer), public.gridex_customer_message_page(uuid,timestamptz,uuid,integer),
  public.gridex_read_customer_message(uuid,uuid), public.gridex_customer_message_delivery_status(uuid) to service_role;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'permissions' and column_name = 'permission')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'permissions' and column_name = 'description') then
    insert into public.permissions (permission, description) values
      ('customer_messages.read', 'Read customer message previews and delivery status'),
      ('customer_messages.draft', 'Create and preview customer message drafts'),
      ('customer_messages.publish_one', 'Schedule a message to one customer'),
      ('customer_messages.publish_bulk', 'Schedule a message to the selected customer audience')
    on conflict (permission) do nothing;
  end if;
end;
$$;

commit;
