begin;
set local lock_timeout = '5s';

-- A cancelled contract can still have an "accepted" intake. Conversely a
-- rejected switch or failed delivery need not mean that signing was aborted.
create function public.gridex_checkout_aborted(s public.website_application_submissions)
returns boolean
language sql immutable security invoker
set search_path = ''
as $$
  with latest as (
    select case when s.ops_status_source_updated_at is not null then s.ops_status_snapshot
                else s.ops_result_snapshot end as receipt
  )
  select coalesce(
    s.status in ('submitting', 'failed')
    and s.signed_at is null and s.signature_snapshot_sha256 is null
    and coalesce(s.contract_status, '') not in ('signed', 'active')
    and coalesce(receipt->>'contract_status', '') not in ('signed', 'active')
    and receipt->>'signed_at' is null and receipt->>'signature_snapshot_sha256' is null
    and receipt #>> '{checkout,thank_you_ready}' is distinct from 'true'
    and (
      (s.status = 'failed' and s.last_error_code is distinct from 'submission_outcome_unknown'
        and s.ops_status_source_updated_at is null)
      or (
        receipt->>'application_number' = s.ops_application_number
        and (s.ops_status_source_updated_at is null or receipt->>'status' = s.ops_status)
        and (s.ops_customer_number is null or receipt->>'customer_number' is null
          or s.ops_customer_number = receipt->>'customer_number')
        and (
          receipt->>'next_step' = 'contract_cancelled'
          or receipt->>'contract_status' in ('cancelled', 'terminated', 'expired')
          or receipt->>'status' in ('rejected', 'cancelled')
          or receipt->>'stage' in ('cancelled', 'validation_failed')
        )
      )
    ), false)
  from latest;
$$;

revoke execute on function public.gridex_checkout_aborted(public.website_application_submissions) from public, anon, authenticated;
grant execute on function public.gridex_checkout_aborted(public.website_application_submissions) to service_role;

create function public.gridex_purge_aborted_portal_seed()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
begin
  if public.gridex_checkout_aborted(new) then
    new.portal_seed := null;
    update public.website_submission_reconciliation_jobs
    set payload = payload - 'portalSeed'
    where submission_attempt_id = new.submission_attempt_id and payload ? 'portalSeed';
  elsif tg_op = 'UPDATE' and new.status = 'submitting' and new.portal_seed is not null
    and old.status = 'failed' and public.gridex_checkout_aborted(old) then
    -- A reconciliation worker may already have read the former payload.
    -- A genuine retry takes the submission lock first, without a seed.
    new.portal_seed := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.gridex_purge_aborted_portal_seed() from public, anon, authenticated;

-- BEFORE triggers run by name. Inspect the snapshot retained by
-- gridex_keep_versioned_submission_status, never a discarded older response.
create trigger gridex_purge_aborted_portal_seed
  before insert or update on public.website_application_submissions
  for each row execute function public.gridex_purge_aborted_portal_seed();

create function public.gridex_filter_aborted_portal_seed()
returns trigger
language plpgsql security invoker
set search_path = ''
as $$
declare
  submission public.website_application_submissions%rowtype;
begin
  -- Serialize a delayed enqueue with cancellation, in submission/job order.
  select * into submission from public.website_application_submissions
    where submission_attempt_id = new.submission_attempt_id for share;
  if public.gridex_checkout_aborted(submission) then
    new.payload := new.payload - 'portalSeed';
  end if;
  return new;
end;
$$;

revoke execute on function public.gridex_filter_aborted_portal_seed() from public, anon, authenticated;
create trigger gridex_filter_aborted_portal_seed
  before insert or update of payload on public.website_submission_reconciliation_jobs
  for each row when (new.payload ? 'portalSeed')
  execute function public.gridex_filter_aborted_portal_seed();

-- Include copies left by older writers, even if only the queue holds a seed.
update public.website_application_submissions s set portal_seed = null
where s.portal_seed is not null and public.gridex_checkout_aborted(s);
update public.website_submission_reconciliation_jobs j set payload = j.payload - 'portalSeed'
from public.website_application_submissions s
where j.submission_attempt_id = s.submission_attempt_id and j.payload ? 'portalSeed'
  and public.gridex_checkout_aborted(s);

commit;
