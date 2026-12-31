begin;

-- Stored with the pending application number under the existing service-only policy.
-- An old web instance has no seed. It can still finish its receipt as before.
alter table public.website_application_submissions add column portal_seed jsonb;

create or replace function public.gridex_confirm_checkout_status_readback(p_attempt uuid, p_application_number text, p_source_time timestamptz)
returns boolean
language plpgsql security invoker
set search_path = ''
as $$
declare
  confirmed public.website_application_submissions%rowtype;
  seed jsonb;
  application jsonb;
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
    and pg_input_is_valid(submission.ops_status_snapshot->>'signed_at', 'timestamp with time zone')
  returning submission.* into confirmed;
  if not found then return false; end if;
  seed := confirmed.portal_seed;
  if seed is null then return true; end if;

  if seed->>'submissionAttemptId' is distinct from p_attempt::text
    or seed->>'offerReference' is distinct from confirmed.offer_reference
    or seed->>'authenticatedUserId' is distinct from confirmed.user_id::text
    or nullif(trim(seed->>'email'), '') is null
    or (confirmed.ops_status_snapshot->>'external_customer_id' is not null
      and confirmed.ops_status_snapshot->>'external_customer_id' <> confirmed.external_customer_id)
    or (confirmed.ops_status_snapshot->>'offer_reference' is not null
      and confirmed.ops_status_snapshot->>'offer_reference' <> confirmed.offer_reference)
  then raise exception 'checkout_portal_identity_mismatch'; end if;

  application := confirmed.ops_status_snapshot || jsonb_build_object(
    'application_reference', coalesce(confirmed.ops_application_reference, confirmed.ops_status_snapshot->>'application_reference'),
    'external_customer_id', confirmed.external_customer_id, 'offer_reference', confirmed.offer_reference
  );
  insert into public.portal_onboarding_jobs (
    submission_attempt_id, status, email, auth_user_id, payload, application_number,
    customer_number, external_customer_id, next_attempt_at
  ) values (
    p_attempt, 'pending', lower(trim(seed->>'email')), confirmed.user_id,
    seed || jsonb_build_object('application', application), p_application_number,
    application->>'customer_number', confirmed.external_customer_id, statement_timestamp()
  ) on conflict (submission_attempt_id) do nothing;
  if not found then
    -- A concurrent immediate receipt can already own this job. Never replace its lease.
    perform 1 from public.portal_onboarding_jobs j
    where j.submission_attempt_id = p_attempt and j.application_number = p_application_number
      and lower(trim(j.email)) = lower(trim(seed->>'email'))
      and lower(trim(j.payload->>'email')) = lower(trim(seed->>'email'))
      and j.customer_number = application->>'customer_number'
      and j.external_customer_id = confirmed.external_customer_id
      and j.payload#>>'{application,customer_number}' = j.customer_number
      and j.payload#>>'{application,external_customer_id}' = j.external_customer_id
      and (confirmed.user_id is null or (
        (j.auth_user_id is null or j.auth_user_id = confirmed.user_id)
        and (j.invitation_auth_user_id is null or j.invitation_auth_user_id = confirmed.user_id)
      ))
    for update;
    if not found then raise exception 'checkout_portal_identity_mismatch'; end if;
  end if;
  update public.website_application_submissions set portal_seed = null where submission_attempt_id = p_attempt;
  return true;
end;
$$;

revoke all on function public.gridex_confirm_checkout_status_readback(uuid,text,timestamptz) from public, anon, authenticated;
grant execute on function public.gridex_confirm_checkout_status_readback(uuid,text,timestamptz) to service_role;

commit;
