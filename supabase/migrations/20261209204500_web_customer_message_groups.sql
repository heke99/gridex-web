begin;

alter table public.web_customer_messages
  drop constraint web_customer_messages_audience_check,
  drop constraint web_customer_messages_check1,
  add constraint web_customer_messages_audience_check check (audience in ('test', 'single', 'group', 'all_linked')),
  add constraint web_customer_messages_recipient_scope check (
    (audience in ('group', 'all_linked') and recipient_number is null and target_type is null and target_reference is null)
    or (audience in ('test', 'single') and recipient_number is not null and length(recipient_number) between 1 and 160)
  );

create function public.gridex_store_customer_message_draft(
  p_actor uuid, p_title text, p_body text, p_audience text, p_recipient_number text, p_group_numbers text[],
  p_target_type text, p_target_reference text, p_send_at timestamptz, p_expires_at timestamptz, p_push_requested boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  draft uuid;
  recipients integer;
  distinct_numbers integer;
  group_numbers text[];
begin
  if p_expires_at <= now() then raise exception 'Expired message' using errcode = '22023'; end if;
  if p_audience = 'group' then
    if coalesce(cardinality(p_group_numbers), 0) not between 2 and 200
      or exists (select 1 from unnest(p_group_numbers) n where n is null or length(btrim(n)) not between 1 and 160) then
      raise exception 'Invalid group recipients' using errcode = '22023';
    end if;
    select array_agg(distinct btrim(n)) into group_numbers from unnest(p_group_numbers) n;
    if cardinality(group_numbers) < 2 then raise exception 'Invalid group recipients' using errcode = '22023'; end if;
  elsif p_group_numbers is not null then
    raise exception 'Group recipients require group audience' using errcode = '22023';
  end if;

  insert into public.web_customer_messages (created_by, title, body, audience, recipient_number, target_type, target_reference,
    send_at, expires_at, push_requested)
  values (p_actor, btrim(p_title), btrim(p_body), p_audience, p_recipient_number, p_target_type, p_target_reference,
    coalesce(p_send_at, now()), p_expires_at, coalesce(p_push_requested, false)) returning id into draft;

  with snapshot as (
    insert into public.web_customer_message_recipients (message_id, user_id, customer_number, external_customer_id)
    select draft, c.user_id, nullif(btrim(c.customer_number), ''), nullif(btrim(c.external_customer_id), '')
    from public.customer_profiles c
    join auth.users u on u.id = c.user_id
    where c.onboarding_state = 'verified' and u.email_confirmed_at is not null
      and (nullif(btrim(c.customer_number), '') is not null or nullif(btrim(c.external_customer_id), '') is not null)
      and (p_audience = 'all_linked' or c.customer_number = p_recipient_number or c.customer_number = any(group_numbers))
    returning customer_number
  ) select count(*), count(distinct customer_number) into recipients, distinct_numbers from snapshot;

  if recipients = 0 or (p_audience in ('test', 'single') and recipients <> 1)
    or (p_audience = 'group' and (recipients <> cardinality(group_numbers) or distinct_numbers <> recipients)) then
    raise exception 'Recipient could not be resolved uniquely' using errcode = '22023';
  end if;
  update public.web_customer_messages set recipient_count = recipients where id = draft;
  return draft;
end;
$$;

create or replace function public.gridex_create_customer_message_base(
  p_actor uuid, p_title text, p_body text, p_audience text, p_recipient_number text,
  p_target_type text, p_target_reference text, p_send_at timestamptz, p_expires_at timestamptz
) returns uuid language sql security definer set search_path = '' as $$
  select public.gridex_store_customer_message_draft(p_actor, p_title, p_body, p_audience, p_recipient_number, null,
    p_target_type, p_target_reference, p_send_at, p_expires_at, false);
$$;

create function public.gridex_create_customer_message_group(
  p_actor uuid, p_title text, p_body text, p_recipient_numbers text[],
  p_send_at timestamptz, p_expires_at timestamptz, p_push_requested boolean default false
) returns uuid language sql security definer set search_path = '' as $$
  select public.gridex_store_customer_message_draft(p_actor, p_title, p_body, 'group', null, p_recipient_numbers,
    null, null, p_send_at, p_expires_at, p_push_requested);
$$;

create or replace function public.gridex_publish_customer_message(p_id uuid, p_actor uuid, p_revision integer, p_recipient_count integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  draft public.web_customer_messages%rowtype;
begin
  select * into draft from public.web_customer_messages where id = p_id for update;
  if not found or draft.withdrawn_at is not null or draft.revision is distinct from p_revision
    or draft.recipient_count is distinct from p_recipient_count then return false; end if;
  if draft.published_at is not null then return true; end if;
  if draft.expires_at <= now() or p_recipient_count <> (select count(*) from public.web_customer_message_recipients where message_id = p_id) then return false; end if;
  if draft.audience = 'group' and exists (
    select 1 from public.web_customer_message_recipients r
    join public.customer_profiles c on c.user_id = r.user_id
    join auth.users u on u.id = r.user_id
    where r.message_id = p_id and (c.onboarding_state is distinct from 'verified' or u.email_confirmed_at is null
      or r.customer_number is distinct from nullif(btrim(c.customer_number), '')
      or r.external_customer_id is distinct from nullif(btrim(c.external_customer_id), ''))
  ) then return false; end if;
  update public.web_customer_messages set published_at = now(), published_by = p_actor where id = p_id;
  return true;
end;
$$;

create or replace function public.gridex_withdraw_customer_message(p_id uuid, p_actor uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.web_customer_messages set withdrawn_at = now(), withdrawn_by = p_actor
  where id = p_id and withdrawn_at is null;
  if found then return true; end if;
  return exists (select 1 from public.web_customer_messages where id = p_id and withdrawn_at is not null);
end;
$$;

revoke all on function public.gridex_store_customer_message_draft(uuid,text,text,text,text,text[],text,text,timestamptz,timestamptz,boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.gridex_create_customer_message_group(uuid,text,text,text[],timestamptz,timestamptz,boolean)
  from public, anon, authenticated;
grant execute on function public.gridex_create_customer_message_group(uuid,text,text,text[],timestamptz,timestamptz,boolean) to service_role;

-- Register a permission definition only. Existing role assignments stay unchanged.
do $$
declare
  code constant text := 'customer_messages.withdraw';
  label constant text := 'Withdraw a scheduled or published customer message';
begin
  if exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'permissions' and column_name = 'permission') then
    insert into public.permissions(permission, description) values (code, label)
    on conflict (permission) do nothing;
  else
    insert into public.permissions(name, key, description)
    values (code, code, label) on conflict do nothing;
    if not exists (select 1 from public.permissions where coalesce(key, name) = code) then
      raise exception 'Conflicting permission definition for %', code;
    end if;
  end if;
end;
$$;

commit;
