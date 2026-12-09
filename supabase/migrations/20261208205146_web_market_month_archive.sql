begin;

create table public.gridex_market_month_archive (
  source_key text not null check (source_key ~ '^[0-9a-f]{64}$'),
  year integer not null check (year between 2000 and 2100),
  month integer not null check (month between 1 and 12),
  price_area text not null check (price_area in ('SE1', 'SE2', 'SE3', 'SE4')),
  revision bigint not null default 0,
  document jsonb,
  verified_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  retry_at timestamptz,
  last_outcome text check (last_outcome in ('ready', 'unpublished', 'partial', 'unavailable')),
  primary key (source_key, year, month, price_area)
);

alter table public.gridex_market_month_archive enable row level security;
revoke all on public.gridex_market_month_archive from public, anon, authenticated, service_role;
grant select on public.gridex_market_month_archive to service_role;
create index gridex_market_month_archive_lease_idx on public.gridex_market_month_archive (source_key, lease_until)
  where lease_token is not null;

create function public.gridex_claim_market_month(p_source text, p_year integer, p_month integer, p_area text, p_refresh boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  slot public.gridex_market_month_archive%rowtype;
  lease uuid;
begin
  if p_source is null or p_source !~ '^[0-9a-f]{64}$' or p_year is null or p_year not between 2000 and 2100
    or p_month is null or p_month not between 1 and 12 or p_area is null or p_area not in ('SE1','SE2','SE3','SE4')
    or make_date(p_year, p_month, 1) >= date_trunc('month', now() at time zone 'Europe/Stockholm')::date then
    raise exception 'Expected a completed Stockholm market month';
  end if;

  select * into slot from public.gridex_market_month_archive
  where source_key = p_source and year = p_year and month = p_month and price_area = p_area;
  if slot.document is not null and p_refresh is not true then
    return jsonb_build_object('state', 'ready', 'document', slot.document, 'revision', slot.revision, 'verifiedAt', slot.verified_at);
  end if;

  -- A short transaction limits outstanding fetches across all instances for this source.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('market-month:' || p_source, 47258));
  select * into slot from public.gridex_market_month_archive
  where source_key = p_source and year = p_year and month = p_month and price_area = p_area;
  if slot.document is not null and (p_refresh is not true or slot.retry_at > now() or slot.lease_until > now()) then
    return jsonb_build_object('state', 'ready', 'document', slot.document, 'revision', slot.revision, 'verifiedAt', slot.verified_at);
  end if;
  if slot.lease_until > now() then return jsonb_build_object('state', 'busy'); end if;
  if slot.retry_at > now() then return jsonb_build_object('state', slot.last_outcome); end if;
  if (select count(*) from public.gridex_market_month_archive where source_key = p_source and lease_until > now() and lease_token is not null) >= 4 then
    return jsonb_build_object('state', 'busy');
  end if;

  lease := gen_random_uuid();
  insert into public.gridex_market_month_archive (source_key, year, month, price_area, lease_token, lease_until)
  values (p_source, p_year, p_month, p_area, lease, now() + interval '2 minutes')
  on conflict (source_key, year, month, price_area) do update
    set lease_token = excluded.lease_token, lease_until = excluded.lease_until;
  return jsonb_build_object('state', 'claimed', 'token', lease);
end;
$$;

create function public.gridex_finish_market_month(p_source text, p_year integer, p_month integer, p_area text,
  p_token uuid, p_outcome text, p_document jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  slot public.gridex_market_month_archive%rowtype;
  first_day date := make_date(p_year, p_month, 1);
  last_day date := (first_day + interval '1 month')::date - 1;
begin
  if p_outcome is null or p_outcome not in ('ready', 'unpublished', 'partial', 'unavailable') then
    raise exception 'Invalid market month outcome';
  end if;
  if p_outcome = 'ready' and (
    jsonb_typeof(p_document) is distinct from 'object'
    or p_document->>'source' is distinct from 'elprisetjustnu_api'
    or p_document->>'priceArea' is distinct from p_area
    or p_document->>'year' is distinct from p_year::text
    or p_document->>'month' is distinct from p_month::text
    or p_document->>'periodStart' is distinct from to_char(first_day, 'YYYY-MM-DD')
    or p_document->>'periodEnd' is distinct from to_char(last_day, 'YYYY-MM-DD')
    or jsonb_typeof(p_document->'avgSpotOre') is distinct from 'number'
    or jsonb_typeof(p_document->'samples') is distinct from 'number'
    or (p_document->>'samples')::numeric not between (last_day - first_day + 1) * 23 and (last_day - first_day + 1) * 100
    or (p_document->>'intervalMinutes' in ('15', '60')) is distinct from true
  ) then raise exception 'A verified, complete market month is required'; end if;

  update public.gridex_market_month_archive as archive
  set lease_token = null, lease_until = null,
      retry_at = now() + case p_outcome when 'ready' then interval '5 minutes' else interval '30 seconds' end,
      last_outcome = p_outcome,
      verified_at = case when p_outcome = 'ready' then now() else archive.verified_at end,
      revision = case when p_outcome = 'ready' and archive.document is distinct from p_document then archive.revision + 1 else archive.revision end,
      document = case when p_outcome = 'ready' then p_document else archive.document end
  where source_key = p_source and year = p_year and month = p_month and price_area = p_area
    and lease_token = p_token and lease_until > now()
  returning * into slot;
  if not found then return null; end if;
  return jsonb_build_object('state', p_outcome, 'document', slot.document, 'revision', slot.revision, 'verifiedAt', slot.verified_at);
end;
$$;

revoke all on function public.gridex_claim_market_month(text,integer,integer,text,boolean),
  public.gridex_finish_market_month(text,integer,integer,text,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.gridex_claim_market_month(text,integer,integer,text,boolean),
  public.gridex_finish_market_month(text,integer,integer,text,uuid,text,jsonb) to service_role;

commit;
