begin;

alter table public.web_push_jobs
  add column capacity_retry boolean not null default false,
  add column manual_retry_at timestamptz,
  add column manual_retry_by uuid,
  add check ((manual_retry_at is null) = (manual_retry_by is null)),
  add check (not capacity_retry or (state = 'failed' and ticket is null and manual_retry_at is null));

create function public.gridex_finish_push_capacity_failure(p_job uuid, p_claim uuid, p_next timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_next is null or not public.gridex_finish_push_job(p_job, p_claim, 'failed', null, p_next) then return false; end if;
  update public.web_push_jobs set capacity_retry = true
  where id = p_job and ticket is null and attempts = 5 and manual_retry_at is null;
  return true;
end;
$$;

create function public.gridex_push_capacity_candidates(p_message uuid, p_channel text)
returns table(job_id uuid, next_at timestamptz)
language sql stable set search_path = '' as $$
  select j.id, j.next_at from public.web_push_jobs j
  join public.web_customer_message_recipients r on r.id = j.recipient_id
  join public.web_customer_messages m on m.id = r.message_id
  join public.web_push_installations i on i.id = j.installation_id
  join public.customer_profiles c on c.user_id = r.user_id
  join auth.users u on u.id = r.user_id
  where m.id = p_message and m.push_requested and m.published_at is not null and m.withdrawn_at is null
    and (m.expires_at is null or m.expires_at > greatest(now(), j.next_at))
    and r.delivered_at > greatest(now(), j.next_at) - interval '24 hours' and r.read_at is null
    and j.channel = p_channel and j.state = 'failed' and j.capacity_retry
    and i.user_id = r.user_id and i.generation = j.installation_generation
    and i.channel = j.channel and i.platform = j.platform and i.expo_token is not null
    and i.updated_at > greatest(now(), j.next_at) - interval '45 days'
    and u.email_confirmed_at is not null and c.onboarding_state = 'verified'
    and r.customer_number is not distinct from nullif(btrim(c.customer_number), '')
    and r.external_customer_id is not distinct from nullif(btrim(c.external_customer_id), '');
$$;

create function public.gridex_push_capacity_retry_status(p_message uuid, p_channel text)
returns table(ready integer, waiting_until timestamptz)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where next_at <= now())::integer, min(next_at) filter (where next_at > now())
  from public.gridex_push_capacity_candidates(p_message, p_channel);
$$;

create function public.gridex_queue_push_capacity_retry(p_message uuid, p_channel text, p_actor uuid)
returns integer language sql security definer set search_path = '' as $$
  with eligible as materialized (
    select j.id from public.gridex_push_capacity_candidates(p_message, p_channel) c
    join public.web_push_jobs j on j.id = c.job_id
    join public.web_customer_message_recipients r on r.id = j.recipient_id
    join public.web_customer_messages m on m.id = r.message_id
    where p_actor is not null and j.next_at <= now() and j.state = 'failed' and j.capacity_retry
      and m.withdrawn_at is null and r.read_at is null
    order by j.next_at, j.id
    limit 20 for update of j, m, r skip locked
  ), requeued as (
    update public.web_push_jobs j set state = 'queued', capacity_retry = false, manual_retry_at = now(),
      manual_retry_by = p_actor, updated_at = now()
    from eligible e where j.id = e.id returning j.id
  ) select count(*)::integer from requeued;
$$;

revoke all on function public.gridex_push_capacity_candidates(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.gridex_finish_push_capacity_failure(uuid, uuid, timestamptz),
  public.gridex_push_capacity_retry_status(uuid, text), public.gridex_queue_push_capacity_retry(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.gridex_finish_push_capacity_failure(uuid, uuid, timestamptz),
  public.gridex_push_capacity_retry_status(uuid, text), public.gridex_queue_push_capacity_retry(uuid, text, uuid) to service_role;

commit;
