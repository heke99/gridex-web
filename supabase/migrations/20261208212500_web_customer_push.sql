begin;

alter table public.web_customer_messages add column push_requested boolean not null default false;
alter table public.web_customer_message_recipients add column push_processed_at timestamptz;
create index web_customer_message_push_due on public.web_customer_message_recipients(delivered_at, id)
  where delivered_at is not null and push_processed_at is null;

alter function public.gridex_create_customer_message(uuid,text,text,text,text,text,text,timestamptz,timestamptz)
  rename to gridex_create_customer_message_base;
create function public.gridex_create_customer_message(
  p_actor uuid, p_title text, p_body text, p_audience text, p_recipient_number text,
  p_target_type text, p_target_reference text, p_send_at timestamptz, p_expires_at timestamptz, p_push_requested boolean default false
) returns uuid language plpgsql security definer set search_path = pg_catalog, public
as $$
declare draft uuid;
begin
  draft := public.gridex_create_customer_message_base(p_actor, p_title, p_body, p_audience, p_recipient_number,
    p_target_type, p_target_reference, p_send_at, p_expires_at);
  update public.web_customer_messages set push_requested = coalesce(p_push_requested, false) where id = draft;
  return draft;
end;
$$;

create table public.web_push_installations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  generation bigint not null check (generation between 1 and 9007199254740991),
  expo_token text unique check (expo_token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{20,128}\]$'),
  channel text not null check (channel in ('preview', 'store')),
  platform text not null check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now(),
  enabled_since timestamptz,
  check ((expo_token is null) = (enabled_since is null))
);
create index web_push_installations_user on public.web_push_installations(user_id) where expo_token is not null;

create table public.web_push_jobs (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.web_customer_message_recipients(id) on delete cascade,
  installation_id uuid not null references public.web_push_installations(id) on delete cascade,
  installation_generation bigint not null,
  channel text not null check (channel in ('preview','store')),
  platform text not null check (platform in ('ios','android')),
  state text not null default 'queued' check (state in ('queued','sending','ticketed','checking','handed_off','failed','skipped','unknown')),
  attempts integer not null default 0,
  next_at timestamptz not null default now(),
  claim uuid,
  lease_until timestamptz,
  ticket text unique,
  ticketed_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(recipient_id, installation_id)
);
create index web_push_jobs_due on public.web_push_jobs(state, next_at, id);
alter table public.web_push_installations enable row level security;
alter table public.web_push_jobs enable row level security;
revoke all on public.web_push_installations, public.web_push_jobs from public, anon, authenticated;

create function public.gridex_set_push_installation(p_id uuid, p_user uuid, p_generation bigint, p_token text, p_channel text, p_platform text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public
as $$
declare current_row public.web_push_installations%rowtype;
begin
  if not exists (select 1 from auth.users where id = p_user and email_confirmed_at is not null) then return false; end if;
  insert into public.web_push_installations as i (id,user_id,generation,expo_token,channel,platform,enabled_since)
  values(p_id,p_user,p_generation,p_token,p_channel,p_platform,case when p_token is not null then now() end)
  on conflict (id) do update set user_id=excluded.user_id, generation=excluded.generation, expo_token=excluded.expo_token,
    channel=excluded.channel,platform=excluded.platform, updated_at=now(), enabled_since=case when i.user_id=excluded.user_id and i.expo_token=excluded.expo_token
      and i.channel=excluded.channel and i.platform=excluded.platform then i.enabled_since else excluded.enabled_since end
  where i.generation < excluded.generation or (i.generation=excluded.generation and i.user_id=excluded.user_id
    and i.expo_token is not distinct from excluded.expo_token and i.channel=excluded.channel and i.platform=excluded.platform);
  if found then return true; end if;
  select * into current_row from public.web_push_installations where id=p_id;
  return current_row.user_id=p_user and current_row.generation=p_generation and current_row.channel=p_channel and current_row.platform=p_platform
    and current_row.expo_token is not distinct from p_token;
exception when unique_violation then return false;
end;
$$;

create function public.gridex_seed_push_jobs(p_limit integer default 50, p_channel text default null) returns integer
language sql security definer set search_path = pg_catalog, public
as $$
  with pending as materialized (
    select r.id,r.user_id,r.delivered_at
    from public.web_customer_message_recipients r join public.web_customer_messages m on m.id=r.message_id
    where r.delivered_at is not null and r.push_processed_at is null and m.push_requested
    order by r.delivered_at,r.id limit greatest(1,least(coalesce(p_limit,50),100)) for update of r skip locked
  ), done as (
    update public.web_customer_message_recipients r set push_processed_at=now() from pending p where r.id=p.id returning r.id
  ), added as (
    insert into public.web_push_jobs(recipient_id,installation_id,installation_generation,channel,platform)
    select p.id,i.id,i.generation,i.channel,i.platform from pending p join public.web_push_installations i on i.user_id=p.user_id
    where p.delivered_at > now()-interval '24 hours' and i.expo_token is not null and i.enabled_since <= p.delivered_at
      and i.updated_at > now()-interval '45 days'
      and (p_channel is null or i.channel=p_channel)
    on conflict(recipient_id,installation_id) do nothing returning id
  )
  select count(*)::integer from added;
$$;

create function public.gridex_claim_push_jobs(p_receipts boolean, p_limit integer default 20, p_channel text default null)
returns table (id uuid, claim uuid, token text, ticket text, attempts integer, reference text)
language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  update public.web_push_jobs j set state=case when j.state='sending' then 'unknown' else 'ticketed' end,
    claim=null,lease_until=null,updated_at=now()
  where j.state in ('sending','checking') and j.lease_until<=now();
  return query
    with candidates as materialized (
      select j.id,i.expo_token,'notification_web_' || replace(r.id::text,'-','') as reference,
      case when p_receipts then j.ticketed_at>now()-interval '24 hours' else
        i.user_id=r.user_id and i.generation=j.installation_generation and i.expo_token is not null
        and i.channel=j.channel and i.platform=j.platform
        and i.updated_at>now()-interval '45 days' and r.delivered_at>now()-interval '24 hours' and r.read_at is null
        and m.withdrawn_at is null and (m.expires_at is null or m.expires_at>now())
        and u.email_confirmed_at is not null and c.onboarding_state='verified'
        and r.customer_number is not distinct from nullif(btrim(c.customer_number),'')
        and r.external_customer_id is not distinct from nullif(btrim(c.external_customer_id),'') end as eligible
      from public.web_push_jobs j join public.web_push_installations i on i.id=j.installation_id
      join public.web_customer_message_recipients r on r.id=j.recipient_id join public.web_customer_messages m on m.id=r.message_id
      join public.customer_profiles c on c.user_id=r.user_id join auth.users u on u.id=r.user_id
      where j.state=(case when p_receipts then 'ticketed' else 'queued' end) and j.next_at<=now()
        and (p_channel is null or j.channel=p_channel)
      order by j.next_at,j.id limit greatest(1,least(coalesce(p_limit,20),50)) for update of j skip locked
    ), claimed as (
      update public.web_push_jobs j set state=case when not coalesce(c.eligible,false) then
        (case when p_receipts then 'unknown' else 'skipped' end) when p_receipts then 'checking' else 'sending' end,
        claim=case when c.eligible then gen_random_uuid() end, lease_until=case when c.eligible then now()+interval '1 minute' end,
        attempts=j.attempts+case when c.eligible and not p_receipts then 1 else 0 end,updated_at=now()
      from candidates c where j.id=c.id
      returning j.id,j.claim,case when not p_receipts then c.expo_token end as token,j.ticket,j.attempts,c.reference
    ) select a.id,a.claim,a.token,a.ticket,a.attempts,a.reference from claimed a where a.claim is not null;
end;
$$;

create function public.gridex_customer_push_target(p_user uuid,p_recipient uuid)
returns table (target_type text,target_reference text)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select m.target_type,m.target_reference
  from public.web_customer_message_recipients r join public.web_customer_messages m on m.id=r.message_id
  join public.customer_profiles c on c.user_id=r.user_id join auth.users u on u.id=r.user_id
  where r.id=p_recipient and r.user_id=p_user and r.delivered_at is not null and m.withdrawn_at is null
    and (m.expires_at is null or m.expires_at>now()) and u.email_confirmed_at is not null and c.onboarding_state='verified'
    and r.customer_number is not distinct from nullif(btrim(c.customer_number),'')
    and r.external_customer_id is not distinct from nullif(btrim(c.external_customer_id),'');
$$;

create function public.gridex_finish_push_job(p_id uuid,p_claim uuid,p_state text,p_ticket text default null,
  p_next timestamptz default null,p_deactivate boolean default false) returns boolean
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare changed public.web_push_jobs%rowtype;
begin
  update public.web_push_jobs j set state=p_state, claim=null,lease_until=null,next_at=coalesce(p_next,now()),
    ticket=coalesce(p_ticket,j.ticket),ticketed_at=case when p_ticket is not null then now() else j.ticketed_at end,updated_at=now()
  where j.id=p_id and j.claim=p_claim and (j.state='sending' and p_state in ('queued','ticketed','failed','unknown')
    or j.state='checking' and p_state in ('ticketed','handed_off','failed','unknown'))
    and (p_ticket is null or (j.state='sending' and p_state='ticketed'))
  returning j.* into changed;
  if not found then return false; end if;
  if p_deactivate and p_state='failed' then
    update public.web_push_installations set expo_token=null,enabled_since=null,updated_at=now()
    where id=changed.installation_id and generation=changed.installation_generation;
  end if;
  return true;
end;
$$;

create function public.gridex_push_message_status(p_message uuid)
returns table (waiting integer, ticketed integer, handed_off_ios integer, handed_off_android integer, failed integer, skipped integer, unknown integer,
  oldest_waiting_at timestamptz, next_attempt_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select count(*) filter(where j.state in ('queued','sending'))::integer, count(*) filter(where j.state in ('ticketed','checking'))::integer,
    count(*) filter(where j.state='handed_off' and j.platform='ios')::integer,
    count(*) filter(where j.state='handed_off' and j.platform='android')::integer,count(*) filter(where j.state='failed')::integer,
    count(*) filter(where j.state='skipped')::integer,count(*) filter(where j.state='unknown')::integer,
    min(j.created_at) filter(where j.state in ('queued','sending','ticketed','checking')),
    min(j.next_at) filter(where j.state in ('queued','ticketed'))
  from public.web_push_jobs j join public.web_customer_message_recipients r on r.id=j.recipient_id where r.message_id=p_message;
$$;

revoke all on function public.gridex_create_customer_message(uuid,text,text,text,text,text,text,timestamptz,timestamptz,boolean),
  public.gridex_set_push_installation(uuid,uuid,bigint,text,text,text),public.gridex_seed_push_jobs(integer,text),public.gridex_claim_push_jobs(boolean,integer,text),
  public.gridex_finish_push_job(uuid,uuid,text,text,timestamptz,boolean),public.gridex_push_message_status(uuid),
  public.gridex_customer_push_target(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gridex_create_customer_message(uuid,text,text,text,text,text,text,timestamptz,timestamptz,boolean),
  public.gridex_set_push_installation(uuid,uuid,bigint,text,text,text),public.gridex_seed_push_jobs(integer,text),public.gridex_claim_push_jobs(boolean,integer,text),
  public.gridex_finish_push_job(uuid,uuid,text,text,timestamptz,boolean),public.gridex_push_message_status(uuid),
  public.gridex_customer_push_target(uuid,uuid) to service_role;

commit;
