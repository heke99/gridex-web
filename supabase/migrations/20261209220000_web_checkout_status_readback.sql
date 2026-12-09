begin;

alter table public.ops_webhook_events
  add column checkout_readback_state text check (checkout_readback_state in (
    'pending', 'processing', 'retry', 'status_applied', 'superseded', 'manual_review'
  )),
  add column checkout_readback_at timestamptz,
  add column checkout_readback_attempts integer not null default 0 check (checkout_readback_attempts >= 0),
  add column checkout_readback_result text;

create index ops_webhook_checkout_readback_due_idx on public.ops_webhook_events (checkout_readback_at)
  where checkout_readback_state in ('pending', 'processing', 'retry');

create function public.gridex_queue_checkout_webhook_readback()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.event_type = 'customer_application.status_changed' and new.status = 'processed'
    and new.signature_valid and new.organization_reference is not null
    and new.checkout_readback_state is null
  then
    if new.payload #>> '{aggregate,type}' = 'website_customer_application'
      and new.payload #>> '{aggregate,reference}' ~ '^[A-Za-z0-9_-]{1,240}$'
      and new.payload #>> '{data,application_number}' ~ '^[A-Za-z0-9_-]{3,200}$'
    then
      new.checkout_readback_state := 'pending';
      new.checkout_readback_at := statement_timestamp();
    else
      new.checkout_readback_state := 'manual_review';
      new.checkout_readback_result := 'stable_application_reference_required';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.gridex_queue_checkout_webhook_readback() from public, anon, authenticated;
create trigger gridex_queue_checkout_webhook_readback
  before insert or update of status on public.ops_webhook_events
  for each row execute function public.gridex_queue_checkout_webhook_readback();

-- Only historical events that already have a durable submission enter the queue.
update public.ops_webhook_events event set status = event.status
where event.event_type = 'customer_application.status_changed' and event.status = 'processed'
  and exists (select 1 from public.website_application_submissions submission
    where submission.ops_application_number = event.payload #>> '{data,application_number}');

create function public.gridex_confirm_checkout_status_readback(p_attempt uuid, p_application_number text, p_source_time timestamptz)
returns boolean
language plpgsql security invoker
set search_path = ''
as $$
begin
  update public.website_application_submissions as submission
  set status = 'accepted',
      signed_at = (submission.ops_status_snapshot->>'signed_at')::timestamptz,
      signature_snapshot_sha256 = submission.ops_status_snapshot->>'signature_snapshot_sha256',
      updated_at = statement_timestamp()
  where submission.submission_attempt_id = p_attempt
    and submission.ops_application_number = p_application_number
    and submission.ops_status_source_updated_at = p_source_time
    and submission.status = 'submitting'
    and submission.ops_status_snapshot->>'application_number' = p_application_number
    and submission.ops_status_snapshot->>'status' in ('accepted', 'completed')
    and submission.ops_status_snapshot->>'stage' = 'canonical_data_committed'
    and submission.ops_status_snapshot->>'contract_status' = 'signed'
    and nullif(trim(submission.ops_status_snapshot->>'customer_number'), '') is not null
    and (submission.ops_customer_number is null or submission.ops_customer_number = submission.ops_status_snapshot->>'customer_number')
    and submission.ops_status_snapshot #> '{checkout,thank_you_ready}' = 'true'::jsonb
    and submission.ops_status_snapshot #>> '{checkout,page_state}' in ('success', 'success_action_required')
    and submission.ops_status_snapshot->>'signature_snapshot_sha256' ~ '^[a-fA-F0-9]{64}$'
    and submission.ops_status_snapshot->>'signed_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
    and pg_input_is_valid(submission.ops_status_snapshot->>'signed_at', 'timestamp with time zone');
  return found;
end;
$$;

revoke all on function public.gridex_confirm_checkout_status_readback(uuid,text,timestamptz) from public, anon, authenticated;
grant execute on function public.gridex_confirm_checkout_status_readback(uuid,text,timestamptz) to service_role;

commit;
