begin;

create or replace function public.gridex_enqueue_website_reconciliation_v1(
  p_submission_attempt_id uuid,
  p_payload jsonb,
  p_reason text
) returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.website_submission_reconciliation_jobs as job (
    submission_attempt_id, status, payload, last_error, next_attempt_at, updated_at
  )
  values (p_submission_attempt_id, 'pending', p_payload, left(p_reason, 2000), now(), now())
  on conflict (submission_attempt_id) do update
  set status = 'pending',
      payload = excluded.payload,
      last_error = excluded.last_error,
      next_attempt_at = excluded.next_attempt_at,
      locked_at = null,
      completed_at = null,
      attempt_count = case when job.payload->>'status' is distinct from 'accepted' and excluded.payload->>'status' = 'accepted' then 0 else job.attempt_count end,
      updated_at = excluded.updated_at
  where (job.payload->>'status' is distinct from 'accepted' and excluded.payload->>'status' = 'accepted')
     or (job.status not in ('processing', 'completed') and
       (job.payload->>'status' is distinct from 'accepted' or excluded.payload->>'status' = 'accepted'));
$$;

-- Restrict this upgrade to the audited body. It changes the replay lookup
-- inside the existing ownership check and invoice lock.
do $migration$
declare
  source text := pg_get_functiondef('public.gridex_import_invoice(text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
  original text := $old$
      and job.status = 'success'
    order by job.created_at desc, job.id desc
    limit 1;
    if v_previous_payload = p_payload
      and v_receipt->>'invoiceId' = v_invoice.id::text
      and v_receipt->>'userId' = v_invoice.user_id::text then
      return v_receipt;
    end if;$old$;
  revised text := $new$
      and job.status = 'success'
      and job.payload = p_payload
      and job.response_payload->>'invoiceId' = v_invoice.id::text
      and job.response_payload->>'userId' = v_invoice.user_id::text
    order by job.created_at desc, job.id desc
    limit 1;
    if found then
      return v_receipt || jsonb_build_object('status', v_invoice.status);
    end if;$new$;
begin
  if strpos(source, original) = 0 then raise exception 'Invoice import function changed before replay upgrade'; end if;
  execute replace(source, original, revised);
end;
$migration$;

create function public.gridex_record_invoice_lookup_failure(
  p_provider text, p_reference text, p_payload jsonb
) returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('invoice:' || jsonb_build_array(p_provider, p_reference)::text, 394108));
  insert into public.integration_sync_jobs (provider_key, entity_type, entity_id, direction, status, payload, last_error, idempotency_key)
  select p_provider, 'invoice', p_reference, 'inbound', 'dead_letter', p_payload,
    'Invoice could not be matched to an existing customer profile', p_provider || ':invoice:' || p_reference
  where not exists (
    select 1 from public.integration_sync_jobs
    where provider_key = p_provider and entity_type = 'invoice' and entity_id = p_reference
      and direction = 'inbound' and status = 'dead_letter'
  );
end;
$$;
revoke all on function public.gridex_record_invoice_lookup_failure(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.gridex_record_invoice_lookup_failure(text,text,jsonb) to service_role;

commit;
