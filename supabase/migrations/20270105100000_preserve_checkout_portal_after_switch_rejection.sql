begin;
set local lock_timeout = '5s';

-- A validation failure or a rejected supplier switch can set the application
-- status to rejected even though the contract is still open for signature.
-- Both existing triggers use this predicate, including for delayed queue writes.
create or replace function public.gridex_checkout_aborted(s public.website_application_submissions)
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
    and receipt->>'application_number' = s.ops_application_number
    and (s.ops_status_source_updated_at is null or receipt->>'status' = s.ops_status)
    and (s.ops_customer_number is null or receipt->>'customer_number' is null
      or s.ops_customer_number = receipt->>'customer_number')
    and (
      receipt->>'next_step' = 'contract_cancelled'
      or receipt->>'contract_status' in ('cancelled', 'terminated', 'expired')
    ), false)
  from latest;
$$;

revoke execute on function public.gridex_checkout_aborted(public.website_application_submissions) from public, anon, authenticated;
grant execute on function public.gridex_checkout_aborted(public.website_application_submissions) to service_role;

-- Report older affected receipts too. Never reconstruct an email or assign
-- an account from partial data. A matching job clears the alert automatically.
create view public.checkout_missing_portal_jobs with (security_invoker = true) as
select s.submission_attempt_id, s.ops_application_number
from public.website_application_submissions s
where s.status = 'accepted' and s.signed_at is not null
  and s.signature_snapshot_sha256 is not null and s.portal_seed is null
  and not exists (
    select from public.portal_onboarding_jobs j
    where j.submission_attempt_id = s.submission_attempt_id
      and j.application_number = s.ops_application_number
      and (s.ops_customer_number is null or j.customer_number = s.ops_customer_number)
      and j.external_customer_id = s.external_customer_id
  );
revoke all on public.checkout_missing_portal_jobs from public, anon, authenticated, service_role;
grant select on public.checkout_missing_portal_jobs to service_role;

-- A delayed confirmation writes accepted before enqueueing. At this point
-- a non-null seed means the existing atomic path is still creating its job.
create function public.gridex_warn_missing_checkout_portal_seed()
returns trigger language plpgsql security invoker
set search_path = ''
as $$
begin
  if exists (select from public.checkout_missing_portal_jobs
             where submission_attempt_id = new.submission_attempt_id) then
    raise warning 'checkout_portal_seed_missing';
  end if;
  return null;
end;
$$;
revoke execute on function public.gridex_warn_missing_checkout_portal_seed() from public, anon, authenticated;
create trigger gridex_warn_missing_checkout_portal_seed
  after update of status on public.website_application_submissions
  for each row when (new.status = 'accepted' and old.status is distinct from 'accepted' and new.portal_seed is null)
  execute function public.gridex_warn_missing_checkout_portal_seed();

commit;
