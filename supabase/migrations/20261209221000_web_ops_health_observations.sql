begin;

create table public.web_ops_health_observations (
  deployment_key text not null check (deployment_key ~ '^[0-9a-f]{64}$'),
  flow text not null check (flow in ('overall', 'integration', 'catalogue', 'checkout', 'diagnostics')),
  observed_at timestamptz not null,
  ready boolean not null,
  successful_at timestamptz,
  failed_at timestamptz,
  primary key (deployment_key, flow)
);

alter table public.web_ops_health_observations enable row level security;
revoke all on table public.web_ops_health_observations from public, anon, authenticated;
grant select, insert, update on public.web_ops_health_observations to service_role;

create function public.gridex_record_ops_health_observations(p_deployment_key text, p_observed_at timestamptz, p_flows jsonb)
returns setof public.web_ops_health_observations
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.web_ops_health_observations as previous
    (deployment_key, flow, observed_at, ready, successful_at, failed_at)
  select p_deployment_key, available.key, p_observed_at, available.value::boolean,
    case when available.value::boolean then p_observed_at end,
    case when not available.value::boolean then p_observed_at end
  from pg_catalog.jsonb_each(p_flows) as available
  where pg_catalog.jsonb_typeof(available.value) = 'boolean'
  on conflict (deployment_key, flow) do update set
    observed_at = greatest(previous.observed_at, excluded.observed_at),
    ready = case when excluded.observed_at > previous.observed_at then excluded.ready else previous.ready end,
    successful_at = greatest(previous.successful_at, excluded.successful_at),
    failed_at = greatest(previous.failed_at, excluded.failed_at);

  return query select * from public.web_ops_health_observations where deployment_key = p_deployment_key order by flow;
end;
$$;

revoke all on function public.gridex_record_ops_health_observations(text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.gridex_record_ops_health_observations(text,timestamptz,jsonb) to service_role;

commit;
