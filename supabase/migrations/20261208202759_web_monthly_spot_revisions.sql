-- A published basis points at a frozen copy of all four local candidate rows.
create table public.gridex_spot_basis_revisions (
  revision bigint generated always as identity primary key,
  year integer not null check (year between 2000 and 2100),
  month integer not null check (month between 1 and 12),
  areas jsonb not null,
  source text not null check (source in ('migrated_baseline', 'admin', 'service')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

alter table public.gridex_spot_basis_revisions enable row level security;
revoke all on public.gridex_spot_basis_revisions from public, anon, authenticated, service_role;
grant select on public.gridex_spot_basis_revisions to service_role;

alter table public.gridex_spot_basis_config
  add column active_revision bigint references public.gridex_spot_basis_revisions(revision);
alter table public.gridex_spot_basis_publish_log
  add column revision bigint references public.gridex_spot_basis_revisions(revision),
  add column previous_revision bigint references public.gridex_spot_basis_revisions(revision);

create function public.gridex_spot_capture_basis(p_year integer, p_month integer)
returns jsonb language sql stable set search_path = '' as $$
  select case when count(*) = 4 then jsonb_agg(
    jsonb_build_object('price_area', price_area, 'avg_spot_ore', avg_spot_ore, 'unit', 'ore_per_kwh',
      'source', source, 'source_payload', source_payload, 'updated_at', updated_at) order by price_area
  ) end
  from public.gridex_monthly_spot_prices
  where year = p_year and month = p_month and price_area in ('SE1', 'SE2', 'SE3', 'SE4')
    and avg_spot_ore not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric);
$$;
revoke all on function public.gridex_spot_capture_basis(integer, integer) from public, anon, authenticated, service_role;

with candidate as (
  select active_year, active_month, updated_by,
         public.gridex_spot_capture_basis(active_year, active_month) as areas
  from public.gridex_spot_basis_config where id = 1
), baseline as (
  insert into public.gridex_spot_basis_revisions (year, month, areas, source, created_by)
  select active_year, active_month, areas, 'migrated_baseline', updated_by
  from candidate where areas is not null
  returning revision
)
update public.gridex_spot_basis_config set active_revision = baseline.revision
from baseline where id = 1;

create function public.gridex_spot_activate_revision(p_revision bigint, p_reason text, p_actor uuid, p_action text)
returns void language plpgsql set search_path = '' as $$
declare
  previous_config public.gridex_spot_basis_config%rowtype;
  target public.gridex_spot_basis_revisions%rowtype;
begin
  select * into strict previous_config from public.gridex_spot_basis_config where id = 1 for update;
  select * into strict target from public.gridex_spot_basis_revisions where revision = p_revision;
  if previous_config.active_revision = p_revision then
    raise exception 'Spot revision is already active';
  end if;

  update public.gridex_spot_basis_config set active_year = target.year, active_month = target.month,
    active_revision = target.revision, updated_by = p_actor, updated_at = now() where id = 1;
  insert into public.gridex_spot_basis_publish_log (
    action, active_year, active_month, previous_year, previous_month, reason, created_by, revision, previous_revision
  ) values (
    p_action, target.year, target.month, previous_config.active_year, previous_config.active_month,
    p_reason, p_actor, target.revision, previous_config.active_revision
  );
end;
$$;
revoke all on function public.gridex_spot_activate_revision(bigint, text, uuid, text) from public, anon, authenticated, service_role;

create function public.gridex_spot_publish_basis_v2(p_year integer, p_month integer, p_reason text, p_actor uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  published_revision bigint;
begin
  if p_year is null or p_year not between 2000 and 2100 or p_month is null or p_month not between 1 and 12 then
    raise exception 'Invalid year/month';
  end if;

  perform 1 from public.gridex_spot_basis_config where id = 1 for update;
  snapshot := public.gridex_spot_capture_basis(p_year, p_month);
  if snapshot is null then
    raise exception 'Four finite area prices are required to publish a spot basis';
  end if;

  insert into public.gridex_spot_basis_revisions (year, month, areas, source, created_by)
  values (p_year, p_month, snapshot, case when p_actor is null then 'service' else 'admin' end, p_actor)
  returning revision into published_revision;
  perform public.gridex_spot_activate_revision(published_revision, p_reason, p_actor, 'publish');
  return published_revision;
end;
$$;

create function public.gridex_spot_restore_basis_v2(p_revision bigint, p_reason text, p_actor uuid)
returns void language sql security definer set search_path = '' as $$
  select public.gridex_spot_activate_revision(p_revision, p_reason, p_actor, 'rollback');
$$;

create or replace function public.gridex_spot_publish_active_basis(p_year integer, p_month integer, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.gridex_spot_publish_basis_v2(p_year, p_month, p_reason, auth.uid());
end;
$$;

create or replace function public.gridex_spot_rollback_last_publish(p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  target_revision bigint;
begin
  perform 1 from public.gridex_spot_basis_config where id = 1 for update;
  select previous_revision into target_revision from public.gridex_spot_basis_publish_log
  where revision is not null order by created_at desc, id desc limit 1;
  if target_revision is null then raise exception 'No previous verified spot revision'; end if;
  perform public.gridex_spot_restore_basis_v2(target_revision, p_reason, auth.uid());
end;
$$;

create function public.gridex_spot_read_active_price_v2(p_year integer, p_month integer, p_area text)
returns numeric language sql stable security definer set search_path = '' as $$
  select (area ->> 'avg_spot_ore')::numeric
  from public.gridex_spot_basis_config config
  join public.gridex_spot_basis_revisions basis on basis.revision = config.active_revision
  cross join lateral jsonb_array_elements(basis.areas) area
  where config.id = 1 and basis.year = p_year and basis.month = p_month and area ->> 'price_area' = p_area;
$$;

revoke all on function public.gridex_spot_publish_basis_v2(integer, integer, text, uuid),
  public.gridex_spot_restore_basis_v2(bigint, text, uuid),
  public.gridex_spot_read_active_price_v2(integer, integer, text),
  public.gridex_spot_publish_active_basis(integer, integer, text), public.gridex_spot_rollback_last_publish(text)
  from public, anon, authenticated;
grant execute on function public.gridex_spot_publish_basis_v2(integer, integer, text, uuid),
  public.gridex_spot_restore_basis_v2(bigint, text, uuid),
  public.gridex_spot_read_active_price_v2(integer, integer, text),
  public.gridex_spot_publish_active_basis(integer, integer, text), public.gridex_spot_rollback_last_publish(text)
  to service_role;
