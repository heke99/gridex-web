begin;

alter table public.ops_webhook_events
  add column invoice_projection_user_id uuid references auth.users(id) on delete set null,
  add column invoice_projection_state text check (invoice_projection_state in (
    'waiting_for_invoice', 'unresolved_customer', 'invalid_invoice_reference', 'ambiguous_invoice',
    'ordering_conflict', 'applied', 'superseded'
  )),
  add column invoice_projection_notice jsonb,
  add column invoice_projected_at timestamptz;

create index ops_webhook_events_waiting_invoice_idx
  on public.ops_webhook_events (invoice_projection_user_id, related_entity_id, occurred_at desc)
  where invoice_projection_state = 'waiting_for_invoice';

alter table public.customer_invoices
  add column ops_invoice_event_time timestamptz,
  add column ops_invoice_event_id text;

create function public.gridex_try_project_ops_invoice_event(p_event_row uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  event public.ops_webhook_events%rowtype;
  invoice public.customer_invoices%rowtype;
  candidates uuid[];
  target_status text;
  state text;
  notice_count integer := 0;
begin
  select * into strict event from public.ops_webhook_events where id = p_event_row;
  if event.invoice_projection_state is distinct from 'waiting_for_invoice' then
    return event.invoice_projection_state;
  end if;
  if not event.signature_valid or event.event_type not in ('invoice.paid', 'invoice.disputed')
    or event.occurred_at is null or event.invoice_projection_user_id is null then
    raise exception 'Invalid invoice projection source';
  end if;

  -- Shared with the importer. Holding the customer lock through matching and
  -- event state updates prevents a first import from missing a concurrent event.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ops-invoice-customer:' || event.invoice_projection_user_id::text, 174035));
  select array_agg(id) into candidates from (
    select id from public.customer_invoices
    where user_id = event.invoice_projection_user_id
      and (tenant_reference is null or tenant_reference = event.organization_reference)
      and (canonical_ops_id = event.related_entity_id and tenant_reference = event.organization_reference
        or external_invoice_ref = event.related_entity_id or invoice_number = event.related_entity_id)
    limit 2
  ) as matches;

  if coalesce(cardinality(candidates), 0) = 0 then return 'waiting_for_invoice'; end if;
  if cardinality(candidates) > 1 then
    state := 'ambiguous_invoice';
  else
    select * into strict invoice from public.customer_invoices where id = candidates[1] for update;
    target_status := case event.event_type when 'invoice.paid' then 'paid' else 'disputed' end;

    if invoice.ops_invoice_event_time > event.occurred_at then
      state := 'superseded';
    elsif (invoice.ops_invoice_event_time = event.occurred_at or
      (invoice.ops_invoice_event_time is null and invoice.status in ('paid', 'disputed')))
      and invoice.status is distinct from target_status then
      -- Neither a timestamp tie nor a historical import proves precedence.
      state := 'ordering_conflict';
    else
      update public.customer_invoices
      set status = target_status,
          paid_at = case when target_status = 'paid' then coalesce(paid_at, event.occurred_at) else paid_at end,
          ops_invoice_event_time = event.occurred_at,
          ops_invoice_event_id = event.event_id,
          raw_payload = coalesce(raw_payload, '{}'::jsonb) || jsonb_build_object('last_ops_webhook', event.payload),
          updated_at = now()
      where id = invoice.id;
      state := 'applied';

      if invoice.status is distinct from target_status and nullif(event.invoice_projection_notice->>'title', '') is not null
        and nullif(event.invoice_projection_notice->>'body', '') is not null then
        insert into public.customer_notifications (
          user_id, channel, category, title, body, related_entity_type,
          related_entity_id, ops_event_id, customer_number, customer_email, external_customer_id,
          link_href, priority, metadata, identity_resolution_status,
          identity_resolution_attempt_count, identity_resolution_last_attempt_at
        ) values (
          invoice.user_id, 'portal', coalesce(event.invoice_projection_notice->>'category', 'invoice'),
          event.invoice_projection_notice->>'title', event.invoice_projection_notice->>'body', 'invoice',
          event.related_entity_id, event.event_id, event.customer_number, event.customer_email, event.external_customer_id,
          event.invoice_projection_notice->>'link', 'normal',
          jsonb_build_object('source', 'ops_webhook', 'event_type', event.event_type, 'organization_reference', event.organization_reference),
          'resolved', 1, now()
        ) on conflict (ops_event_id) where ops_event_id is not null do nothing;
        get diagnostics notice_count = row_count;
      end if;
    end if;
  end if;

  update public.ops_webhook_events
  set invoice_projection_state = state,
      invoice_projected_at = case when state = 'applied' then now() else null end,
      invoice_projection_notice = null,
      notification_created = notification_created or notice_count > 0
  where id = p_event_row;
  return state;
end;
$$;

revoke all on function public.gridex_try_project_ops_invoice_event(uuid) from public, anon, authenticated;
grant execute on function public.gridex_try_project_ops_invoice_event(uuid) to service_role;

-- Preserve the published RPC signatures and the non-invoice event behavior.
do $migration$
declare
  webhook text := pg_get_functiondef('public.apply_ops_domain_event_v2(text,text,text,text,timestamptz,text,jsonb,text,text,text,text,text,text,text,text,text,text,text)'::regprocedure);
  invoice_import text := pg_get_functiondef('public.gridex_import_invoice(text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
  webhook_before text := $old$
    if p_event_type = 'invoice.paid' then
      v_invoice_status := 'paid';
    elsif p_event_type = 'invoice.disputed' then
      v_invoice_status := 'disputed';
    else
      v_invoice_status := null;
    end if;

    if v_invoice_status is not null and nullif(trim(p_related_entity_id), '') is not null then
      update public.customer_invoices
         set status = v_invoice_status,
             paid_at = case when v_invoice_status = 'paid' then coalesce(paid_at, p_created_at) else paid_at end,
             raw_payload = coalesce(raw_payload, '{}'::jsonb) || jsonb_build_object('last_ops_webhook', p_payload),
             updated_at = now()
       where v_user_id is not null
         and user_id = v_user_id
         and (external_invoice_ref = trim(p_related_entity_id) or invoice_number = trim(p_related_entity_id));
    end if;

    if nullif(trim(p_notification_title), '') is not null and nullif(trim(p_notification_body), '') is not null then$old$;
  webhook_after text := $new$
    if p_event_type in ('invoice.paid', 'invoice.disputed') then
      if v_user_id is null or not exists (
        select 1 from public.customer_profiles cp where cp.user_id = v_user_id and (
          cp.portal_identity_id = nullif(trim(p_portal_user_id), '')
          or cp.external_identity_ref = nullif(trim(p_customer_id), '')
          or cp.billing_customer_ref = nullif(trim(p_customer_id), '')
          or cp.customer_number = nullif(trim(p_customer_number), '')
          or cp.external_customer_id = nullif(trim(p_external_customer_id), '')
        )
      ) then
        v_invoice_status := 'unresolved_customer';
      elsif p_related_entity_type is distinct from 'invoice' or nullif(trim(p_related_entity_id), '') is null
        or length(trim(p_related_entity_id)) > 240 then
        v_invoice_status := 'invalid_invoice_reference';
      else
        v_invoice_status := 'waiting_for_invoice';
        perform pg_advisory_xact_lock(hashtextextended('ops-invoice-customer:' || v_user_id::text, 174035));
      end if;

      update public.ops_webhook_events set
        related_entity_id = nullif(trim(p_related_entity_id), ''),
        invoice_projection_state = v_invoice_status,
        invoice_projection_user_id = case when v_invoice_status = 'waiting_for_invoice' then v_user_id else null end,
        invoice_projection_notice = case when v_invoice_status = 'waiting_for_invoice' then jsonb_build_object(
          'category', nullif(trim(p_notification_category), ''), 'title', trim(p_notification_title),
          'body', trim(p_notification_body), 'link', p_notification_link_href
        ) else null end
      where id = v_event_row_id;
      if v_invoice_status = 'waiting_for_invoice' then
        v_invoice_status := public.gridex_try_project_ops_invoice_event(v_event_row_id);
        select e.notification_created into v_notification_created from public.ops_webhook_events e where id = v_event_row_id;
      end if;
    end if;

    if v_invoice_status is null and nullif(trim(p_notification_title), '') is not null and nullif(trim(p_notification_body), '') is not null then$new$;
  duplicate_before text := $old$return query select 'duplicate'::text, false, null::bigint, v_existing.notification_created;$old$;
  duplicate_after text := $new$return query select case
        when v_existing.invoice_projection_state is not null then 'duplicate:' || v_existing.invoice_projection_state
        when v_existing.status in ('retryable_failure', 'permanent_failure') then 'duplicate:' || v_existing.status
        else 'duplicate'
      end, false, null::bigint, v_existing.notification_created;$new$;
  result_before text := $old$return query select 'applied'::text, false, null::bigint, v_notification_created;$old$;
  result_after text := $new$return query select coalesce(v_invoice_status, 'applied'), false, null::bigint, v_notification_created;$new$;
  import_lock text := $old$  select i.* into v_invoice
  from public.customer_invoices as i$old$;
  import_lock_after text := $new$  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ops-invoice-customer:' || v_profile.user_id::text, 174035));
  select i.* into v_invoice
  from public.customer_invoices as i$new$;
  import_patch text := $old$  v_patch := jsonb_populate_record(v_invoice, p_fields);
  v_patch.raw_payload := coalesce(v_invoice.raw_payload, '{}'::jsonb) || p_payload;$old$;
  import_patch_after text := $new$  v_patch := jsonb_populate_record(v_invoice, p_fields);
  v_patch.raw_payload := coalesce(v_invoice.raw_payload, '{}'::jsonb) || p_payload;
  if v_invoice.ops_invoice_event_id is not null then
    -- These fields already reflect a verified OPS status event. The import
    -- payload carries no comparable source revision for the settlement state.
    v_patch.status := v_invoice.status;
    v_patch.paid_at := v_invoice.paid_at;
    v_patch.raw_payload := v_patch.raw_payload || jsonb_build_object('last_ops_webhook', v_invoice.raw_payload->'last_ops_webhook');
  end if;$new$;
  profile_contact_fields text := $old$    email = coalesce(p_customer->>'email', email),
    email_verified_at = case when p_customer ? 'email' then now() else email_verified_at end,
    first_name = coalesce(p_customer->>'first_name', first_name),
    last_name = coalesce(p_customer->>'last_name', last_name),
    full_name = coalesce(p_customer->>'full_name', full_name),
    phone = coalesce(p_customer->>'phone', phone),
$old$;
  import_receipt text := $old$  v_job := gen_random_uuid();$old$;
  import_receipt_after text := $new$  for v_projection in
    select e.id from public.ops_webhook_events e
    where e.invoice_projection_user_id = v_invoice.user_id and e.invoice_projection_state = 'waiting_for_invoice'
      and e.related_entity_id in (v_invoice.canonical_ops_id, v_invoice.external_invoice_ref, v_invoice.invoice_number)
    order by e.occurred_at desc, e.received_at, e.id
  loop
    perform public.gridex_try_project_ops_invoice_event(v_projection);
  end loop;
  select * into strict v_invoice from public.customer_invoices where id = v_invoice.id;

  v_job := gen_random_uuid();$new$;
begin
  if strpos(webhook, webhook_before) = 0 or strpos(webhook, duplicate_before) = 0 or strpos(webhook, result_before) = 0
    or strpos(invoice_import, import_lock) = 0 or strpos(invoice_import, import_patch) = 0 or strpos(invoice_import, import_receipt) = 0
    or strpos(invoice_import, 'v_lock text;') = 0 or strpos(invoice_import, profile_contact_fields) = 0 then
    raise exception 'Invoice webhook or import definition changed before projection upgrade';
  end if;
  webhook := replace(webhook, webhook_before, webhook_after);
  webhook := replace(webhook, duplicate_before, duplicate_after);
  webhook := replace(webhook, result_before, result_after);
  webhook := replace(webhook, 'when v_notification_created then', 'when v_invoice_status is not null then ''invoice_projection:'' || v_invoice_status when v_notification_created then');
  execute webhook;

  invoice_import := replace(invoice_import, 'v_lock text;', 'v_lock text; v_projection uuid;');
  invoice_import := replace(invoice_import, import_lock, import_lock_after);
  invoice_import := replace(invoice_import, import_patch, import_patch_after);
  invoice_import := replace(invoice_import, profile_contact_fields, '');
  invoice_import := replace(invoice_import, import_receipt, import_receipt_after);
  execute invoice_import;
end;
$migration$;

commit;
