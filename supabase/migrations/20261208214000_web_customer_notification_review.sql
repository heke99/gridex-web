begin;

create table public.web_customer_notification_reviews (
  notification_id uuid not null references public.customer_notifications(id) on delete cascade,
  previous_attempt integer not null check (previous_attempt >= 0),
  actor_id uuid not null,
  outcome text not null check (outcome in ('confirmed', 'still_ambiguous', 'unverified_source')),
  reviewed_at timestamptz not null default now(),
  primary key (notification_id, previous_attempt)
);

alter table public.web_customer_notification_reviews enable row level security;
revoke all on public.web_customer_notification_reviews from public, anon, authenticated;
grant select on public.web_customer_notification_reviews to service_role;

create index web_customer_notifications_review_queue
  on public.customer_notifications(created_at desc, id desc)
  where user_id is null and identity_resolution_status = 'ambiguous';

create function public.gridex_review_customer_notification(
  p_notification uuid, p_previous_attempt integer, p_external_reference text, p_actor uuid
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  notice public.customer_notifications%rowtype;
  matched_user uuid;
  result text;
begin
  if p_actor is null or p_previous_attempt is null or p_previous_attempt < 0
    or p_external_reference is null or length(p_external_reference) not between 1 and 240 then
    return 'stale';
  end if;

  select * into notice from public.customer_notifications where id = p_notification for update;
  if not found or notice.external_customer_id is distinct from p_external_reference then return 'stale'; end if;
  select outcome into result from public.web_customer_notification_reviews
  where notification_id = p_notification and previous_attempt = p_previous_attempt and actor_id = p_actor;
  if found then return result; end if;

  if notice.user_id is not null or notice.identity_resolution_status <> 'ambiguous'
    or notice.identity_resolution_attempt_count is distinct from p_previous_attempt then return 'stale'; end if;

  if not exists (
    select 1 from public.ops_webhook_events e
    where e.event_id = notice.ops_event_id and e.signature_valid and e.notification_created
      and e.external_customer_id = p_external_reference
      and e.organization_reference = notice.metadata->>'organization_reference'
  ) then
    result := 'unverified_source';
  else
    -- Require the signed external reference and a verified account. A second
    -- profile matching any of the original identifiers keeps the notice held.
    select c.user_id into matched_user
    from public.customer_profiles c
    join auth.users u on u.id = c.user_id
    where c.external_customer_id = p_external_reference and c.onboarding_state = 'verified'
      and u.email_confirmed_at is not null
      and not exists (
        select 1 from public.customer_profiles other
        where other.user_id <> c.user_id and (
          other.external_customer_id = p_external_reference
          or other.customer_number = notice.customer_number
          or other.contract_customer_ref = notice.customer_number
          or lower(other.email) = lower(notice.customer_email)
        )
      )
    for share of c, u;
    result := case when matched_user is null then 'still_ambiguous' else 'confirmed' end;
  end if;

  update public.customer_notifications
  set user_id = matched_user,
      identity_resolution_status = case when matched_user is null then 'ambiguous' else 'resolved' end,
      identity_resolution_attempt_count = p_previous_attempt + 1,
      identity_resolution_last_attempt_at = now(),
      identity_resolution_next_attempt_at = null,
      identity_resolution_error = case result
        when 'unverified_source' then 'No verified source event supports this customer reference.'
        when 'still_ambiguous' then 'Conflicting or unverified customer identifiers still prevent assignment.'
        else null end
  where id = p_notification;

  insert into public.web_customer_notification_reviews (notification_id, previous_attempt, actor_id, outcome)
  values (p_notification, p_previous_attempt, p_actor, result);
  return result;
end;
$$;

revoke all on function public.gridex_review_customer_notification(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.gridex_review_customer_notification(uuid, integer, text, uuid) to service_role;

commit;
