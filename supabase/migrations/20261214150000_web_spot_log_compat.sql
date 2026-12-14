-- Older installations require snapshot and lack the previous period.
-- Keep historical rows intact. Only record published prices, never provider payloads.
begin;
set local lock_timeout = '5s';

alter table public.gridex_spot_basis_publish_log
  add column if not exists previous_year integer,
  add column if not exists previous_month integer,
  add column if not exists snapshot jsonb;

create or replace function public.gridex_spot_activate_revision(p_revision bigint, p_reason text, p_actor uuid, p_action text)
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
    action, active_year, active_month, previous_year, previous_month, reason, created_by, revision, previous_revision, snapshot
  ) values (
    p_action, target.year, target.month, previous_config.active_year, previous_config.active_month,
    p_reason, p_actor, target.revision, previous_config.active_revision,
    (select jsonb_agg(jsonb_build_object(
      'price_area', area -> 'price_area', 'avg_spot_ore', area -> 'avg_spot_ore', 'unit', area -> 'unit'
    ) order by area ->> 'price_area') from jsonb_array_elements(target.areas) area)
  );
end;
$$;
revoke all on function public.gridex_spot_activate_revision(bigint, text, uuid, text) from public, anon, authenticated, service_role;

commit;
