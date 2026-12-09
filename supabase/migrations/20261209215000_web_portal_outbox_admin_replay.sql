begin;

alter table public.customer_portal_write_outbox add column provider_retry_not_before timestamptz;

alter table public.customer_portal_write_outbox add constraint portal_outbox_provider_retry_hold_check
  check (provider_retry_not_before is null or next_attempt_at >= provider_retry_not_before);

create table public.customer_portal_outbox_admin_decisions (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid references public.customer_portal_write_outbox(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  reason text not null check (length(reason) between 1 and 240),
  decision text not null check (decision = 'requeued'),
  previous_status text not null,
  previous_attempt_count integer not null,
  previous_next_attempt_at timestamptz not null,
  provider_retry_not_before timestamptz,
  created_at timestamptz not null default now()
);
alter table public.customer_portal_outbox_admin_decisions enable row level security;
revoke all on table public.customer_portal_outbox_admin_decisions from public, anon, authenticated;
grant select on table public.customer_portal_outbox_admin_decisions to service_role;
create index portal_outbox_admin_decision_rows_idx on public.customer_portal_outbox_admin_decisions(outbox_id, created_at desc);

create function public.gridex_requeue_portal_write_v1(p_outbox_id uuid, p_expected_updated_at timestamptz, p_actor_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  item public.customer_portal_write_outbox%rowtype;
  decision_time timestamptz := now();
  reason text := nullif(btrim(p_reason), '');
begin
  if p_actor_id is null or reason is null or length(reason) > 240 then
    raise exception 'Invalid portal outbox decision' using errcode = '22023';
  end if;
  select * into item from public.customer_portal_write_outbox where id = p_outbox_id for update;
  if not found then return 'outbox_not_found'; end if;
  if item.status in ('pending', 'processing') then return 'outbox_retry_in_progress'; end if;
  if p_expected_updated_at is not null and item.updated_at <> p_expected_updated_at then return 'outbox_row_changed'; end if;
  if item.provider_retry_not_before > decision_time or (item.status = 'failed' and item.next_attempt_at > decision_time) then
    return 'outbox_retry_not_due';
  end if;
  if item.status not in ('failed', 'dead_letter')
     or (item.status = 'dead_letter' and item.provider_retry_not_before is null and item.last_http_status in (429,503,504))
     or (item.status = 'dead_letter' and (item.last_error_code = 'move_out_rejected' or
       (item.last_error_code = 'outbox_attempts_exhausted' and item.last_error_message like 'Last attempt outcome is unknown.%'))) then
    return 'outbox_retry_requires_review';
  end if;

  update public.customer_portal_write_outbox set status = 'pending', attempt_count = 0, next_attempt_at = decision_time,
    dead_letter_at = null, completed_at = null, last_error_code = null, last_error_message = null, last_http_status = null,
    updated_at = decision_time where id = p_outbox_id;
  insert into public.customer_portal_outbox_admin_decisions(outbox_id, actor_id, reason, decision, previous_status,
    previous_attempt_count, previous_next_attempt_at, provider_retry_not_before)
  values(p_outbox_id, p_actor_id, reason, 'requeued', item.status, item.attempt_count, item.next_attempt_at, item.provider_retry_not_before);
  return 'queued';
end $$;

revoke all on function public.gridex_requeue_portal_write_v1(uuid,timestamptz,uuid,text) from public, anon, authenticated;
grant execute on function public.gridex_requeue_portal_write_v1(uuid,timestamptz,uuid,text) to service_role;

commit;
