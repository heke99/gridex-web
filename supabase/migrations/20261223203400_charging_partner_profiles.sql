-- Gridex owns the directory. All writes are server actions, after an active superadmin check.
create table public.gridex_charging_brands (
 id uuid primary key default gen_random_uuid(),
 host text not null unique check (host=lower(host) and char_length(host) between 4 and 253),
 name text not null check (char_length(btrim(name)) between 2 and 120),
 account_id uuid unique,
 logo_url text not null check (logo_url like 'https://%'),
 support_url text not null check (support_url like 'https://%'),
 privacy_url text not null check (privacy_url like 'https://%'),
 accent text not null check(accent ~ '^#[A-Fa-f0-9]{6}$'),
 published boolean not null default false,
 version integer not null default 1 check(version>0),
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 check (not published or account_id is not null)
);
alter table public.gridex_charging_brands enable row level security;
revoke all on public.gridex_charging_brands from public, anon, authenticated;
grant select,insert,update on public.gridex_charging_brands to service_role;
revoke delete,truncate on public.gridex_charging_brands from service_role;

create table public.gridex_charging_brand_history (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references public.gridex_charging_brands(id),
 version integer not null,
 changed_by uuid not null,
 changed_at timestamptz not null default now(),
 snapshot jsonb not null,
 unique(profile_id,version)
);
alter table public.gridex_charging_brand_history enable row level security;
revoke all on public.gridex_charging_brand_history from public, anon, authenticated, service_role;
grant select on public.gridex_charging_brand_history to service_role;

create function public.gridex_record_charging_brand() returns trigger
 language plpgsql security definer set search_path = '' as $$
begin
 if tg_op='UPDATE' and (new.version<>old.version+1 or old.published and
    (new.published or new.host<>old.host or new.account_id is distinct from old.account_id)) then
   raise exception 'Unpublish the current profile before editing';
 end if;
 insert into public.gridex_charging_brand_history(profile_id,version,changed_by,snapshot)
 values(new.id,new.version,new.updated_by,to_jsonb(new)-'updated_by');
 return new;
end $$;
revoke all on function public.gridex_record_charging_brand() from public, anon, authenticated, service_role;
create trigger gridex_charging_brand_history after insert or update on public.gridex_charging_brands
 for each row execute function public.gridex_record_charging_brand();
