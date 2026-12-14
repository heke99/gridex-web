begin;

-- A delegated QR manager must ALSO pass current central Staff membership on
-- every request. This row alone gives no access and never grants invitations.
create table public.support_referral_managers (
  actor_id uuid primary key,
  enabled boolean not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  revision integer not null default 1,
  check (actor_id <> changed_by)
);
alter table public.support_referral_managers enable row level security;
revoke all on public.support_referral_managers from public,anon,authenticated,service_role;
grant select,insert,update on public.support_referral_managers to service_role;
create policy support_referral_managers_service on public.support_referral_managers for all to service_role
  using (true) with check (true);

-- A grant is per code and verified local Auth subject, never a Staff membership.
create table public.support_referral_access (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.support_referral_codes(id),
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 320),
  user_id uuid references auth.users(id) on delete cascade,
  state text not null check (state in ('sending','invited','active','revoked','failed')),
  revision integer not null default 1,
  operation_id uuid not null unique,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (code_id, email),
  check (state not in ('active','invited') or user_id is not null),
  check (state <> 'active' or accepted_at is not null)
);
create index support_referral_access_by_subject on public.support_referral_access (user_id, state);
create index support_referral_access_by_email on public.support_referral_access (email, state);
alter table public.support_referral_access enable row level security;
revoke all on public.support_referral_access from public, anon, authenticated, service_role;
grant select,update(user_id,state,revision,changed_by,changed_at,accepted_at)
  on public.support_referral_access to service_role;
create policy support_referral_access_service on public.support_referral_access for all to service_role
  using (true) with check (true);

-- Only an explicit staff action can start delivery. A stale form may not
-- reinstate a revoked grant or send a second invitation for the same operation.
create function public.gridex_claim_referral_access_v1(
  p_code uuid, p_email text, p_actor uuid, p_operation uuid, p_revision integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  claim uuid;
begin
  if p_revision = 0 then
    insert into public.support_referral_access(code_id,email,operation_id,changed_by,state)
    values(p_code,p_email,p_operation,p_actor,'sending')
    on conflict do nothing returning id into claim;
  elsif p_revision > 0 then
    update public.support_referral_access
       set state='sending',operation_id=p_operation,revision=revision+1,changed_by=p_actor,
           changed_at=now(),accepted_at=null,user_id=null
     where code_id=p_code and email=p_email and revision=p_revision and operation_id<>p_operation
       and (state in ('failed','revoked') or (state in ('invited','sending') and changed_at < now() - interval '1 minute'))
     returning id into claim;
  end if;
  return claim;
end $$;

-- Acceptance is an explicit POST. Identity is verified again against tenant
-- Auth. Only grants for this subject and the confirmed address are accepted.
create function public.gridex_accept_referral_access_v1(p_subject uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  confirmed text;
begin
  select lower(email) into confirmed from auth.users
   where id=p_subject and email_confirmed_at is not null and deleted_at is null
     and (banned_until is null or banned_until<=now());
  if confirmed is null then return false; end if;
  update public.support_referral_access set state='active',accepted_at=now(),revision=revision+1
    where user_id=p_subject and email=confirmed and state='invited' and changed_at>now()-interval '7 days';
  return exists(select 1 from public.support_referral_access
    where user_id=p_subject and email=confirmed and state='active');
end $$;

-- This projection deliberately has no customer or internal referrer fields.
-- Only the user's own verified Supabase session may call it.
create function public.gridex_my_referral_codes_v1()
returns table(id uuid,company_name text,active boolean,inquiry_count bigint)
language sql stable security definer set search_path = '' as $$
  select r.id,r.company_name,r.active,r.inquiry_count
    from public.support_referral_access a
    join auth.users u on u.id=a.user_id and lower(u.email)=a.email
    join public.support_referral_summary r on r.id=a.code_id
   where a.user_id=(select auth.uid()) and a.state='active' and u.email_confirmed_at is not null
     and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
   order by r.created_at desc,r.id desc
$$;
revoke all on function public.gridex_claim_referral_access_v1(uuid,text,uuid,uuid,integer),
  public.gridex_accept_referral_access_v1(uuid), public.gridex_my_referral_codes_v1()
  from public,anon,authenticated,service_role;
grant execute on function public.gridex_claim_referral_access_v1(uuid,text,uuid,uuid,integer),
  public.gridex_accept_referral_access_v1(uuid) to service_role;
grant execute on function public.gridex_my_referral_codes_v1() to authenticated;
commit;
