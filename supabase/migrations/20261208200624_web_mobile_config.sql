begin;

create table public.web_mobile_config_revisions (
  id uuid primary key default gen_random_uuid(),
  revision bigint unique check (revision > 0 and revision <= 9007199254740991),
  base_revision bigint not null check (base_revision >= 0),
  effective_at timestamptz not null,
  expires_at timestamptz check (expires_at > effective_at),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  reason text not null check (length(btrim(reason)) between 1 and 300),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  published_at timestamptz,
  published_by uuid,
  restored_from bigint references public.web_mobile_config_revisions(revision),
  check ((revision is null and published_at is null and published_by is null) or
         (revision is not null and published_at is not null and published_by is not null))
);
create index web_mobile_config_effective_idx on public.web_mobile_config_revisions(effective_at desc, revision desc)
  where revision is not null;

alter table public.web_mobile_config_revisions enable row level security;
revoke all on public.web_mobile_config_revisions from public, anon, authenticated;
grant select, insert, update on public.web_mobile_config_revisions to service_role;

create function public.gridex_publish_web_mobile_config(
  p_draft_id uuid,
  p_expected_revision bigint,
  p_actor uuid
) returns bigint
language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare
  target public.web_mobile_config_revisions%rowtype;
  head bigint;
begin
  perform pg_advisory_xact_lock(106117, 1);
  select * into target from public.web_mobile_config_revisions where id = p_draft_id for update;
  if not found then raise exception 'Mobile configuration draft missing' using errcode = 'P0002'; end if;
  if target.revision is not null then return target.revision; end if;

  select coalesce(max(revision), 0) into head from public.web_mobile_config_revisions;
  if head <> p_expected_revision or head <> target.base_revision then
    raise exception 'Mobile configuration changed after preview' using errcode = '40001';
  end if;
  if target.expires_at <= now() then
    raise exception 'Mobile configuration draft expired' using errcode = '22023';
  end if;
  update public.web_mobile_config_revisions
  set revision = head + 1, published_at = now(), published_by = p_actor
  where id = p_draft_id;
  return head + 1;
end;
$$;

revoke all on function public.gridex_publish_web_mobile_config(uuid,bigint,uuid) from public, anon, authenticated;
grant execute on function public.gridex_publish_web_mobile_config(uuid,bigint,uuid) to service_role;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'permissions' and column_name = 'permission')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'permissions' and column_name = 'description') then
    insert into public.permissions (permission, description) values
      ('mobile_config.read', 'Read app configuration and history'),
      ('mobile_config.write', 'Create and preview app configuration drafts'),
      ('mobile_config.publish', 'Publish app configuration drafts'),
      ('mobile_config.restore', 'Restore a previous app configuration')
    on conflict (permission) do nothing;
  end if;
end;
$$;

commit;
