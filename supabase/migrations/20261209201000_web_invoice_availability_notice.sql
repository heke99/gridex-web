begin;

create table public.web_invoice_availability_notices (
  organization_reference text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_reference text not null,
  invoice_id uuid not null,
  source_event_id text not null,
  created_at timestamptz not null default now(),
  primary key (organization_reference, user_id, invoice_reference),
  unique (organization_reference, user_id, invoice_id)
);

alter table public.web_invoice_availability_notices enable row level security;
revoke all on public.web_invoice_availability_notices from public, anon, authenticated;
grant select on public.web_invoice_availability_notices to service_role;

create function public.gridex_try_publish_ops_invoice_notice(p_event public.ops_webhook_events)
returns text language plpgsql security definer set search_path = '' as $$
declare
  invoice public.customer_invoices%rowtype;
  candidates uuid[];
  owners uuid[];
  inserted integer;
  reference text := p_event.related_entity_id;
begin
  if p_event.event_type <> 'invoice.sent' or not p_event.signature_valid or p_event.occurred_at is null
    or p_event.organization_reference is null or p_event.invoice_projection_user_id is null then
    raise exception 'Invalid invoice availability source';
  end if;
  if p_event.related_entity_type is distinct from 'invoice' or reference is null or reference !~ '^[A-Za-z0-9_-]{1,240}$' then
    return 'invalid_invoice_reference';
  end if;

  -- The importer can retry a waiting event after the original account links
  -- have changed. Check the signed identifiers again before assigning a notice.
  select array_agg(cp.user_id) into owners from public.customer_profiles cp where
    cp.portal_identity_id = nullif(trim(p_event.portal_user_id), '')
    or cp.external_identity_ref = nullif(trim(p_event.customer_id), '')
    or cp.billing_customer_ref = nullif(trim(p_event.customer_id), '')
    or cp.customer_number = nullif(trim(p_event.customer_number), '')
    or cp.external_customer_id = nullif(trim(p_event.external_customer_id), '');
  if cardinality(owners) is distinct from 1 or owners[1] is distinct from p_event.invoice_projection_user_id
    or exists (select 1 from public.customer_profiles cp where cp.user_id <> p_event.invoice_projection_user_id
      and lower(cp.email) = lower(nullif(trim(p_event.customer_email), ''))) then
    return 'unresolved_customer';
  end if;

  select array_agg(id) into candidates from (
    select id from public.customer_invoices where user_id = p_event.invoice_projection_user_id
      and (tenant_reference = p_event.organization_reference or tenant_reference is null)
      and (external_invoice_ref = reference or (canonical_ops_id = reference and tenant_reference = p_event.organization_reference))
    limit 2
  ) matches;
  if candidates is null then return 'waiting_for_invoice'; end if;
  if cardinality(candidates) > 1 then return 'ambiguous_invoice'; end if;
  select * into strict invoice from public.customer_invoices where id = candidates[1] for update;
  if invoice.status in ('cancelled', 'credited') then return 'superseded'; end if;
  if invoice.status not in ('issued', 'sent', 'paid', 'overdue', 'disputed') then return 'waiting_for_invoice'; end if;

  -- Existing deployments may already have notified on invoice.created. Keep
  -- that original record and suppress a new projection for the same invoice.
  if exists (
    select 1 from public.customer_notifications n join public.ops_webhook_events e on e.event_id = n.ops_event_id
    where n.user_id = invoice.user_id and n.related_entity_type = 'invoice'
      and n.related_entity_id in (invoice.canonical_ops_id, invoice.external_invoice_ref, reference)
      and e.organization_reference = p_event.organization_reference and e.signature_valid
      and e.event_type in ('invoice.created', 'invoice.sent')
  ) then return 'superseded'; end if;

  insert into public.web_invoice_availability_notices (organization_reference, user_id, invoice_reference, invoice_id, source_event_id)
  values (p_event.organization_reference, invoice.user_id, coalesce(invoice.canonical_ops_id, invoice.external_invoice_ref), invoice.id, p_event.event_id)
  on conflict do nothing;
  get diagnostics inserted = row_count;
  if inserted = 0 then return 'superseded'; end if;

  insert into public.customer_notifications (
    user_id, channel, category, title, body, related_entity_type, related_entity_id, ops_event_id,
    link_href, metadata, identity_resolution_status, identity_resolution_attempt_count, identity_resolution_last_attempt_at
  ) values (
    invoice.user_id, 'portal', 'invoice', 'Ny faktura finns på Mina sidor', 'En ny faktura finns nu tillgänglig.',
    'invoice', reference, p_event.event_id, '/mina-sidor/fakturor',
    jsonb_build_object('source', 'ops_webhook', 'event_type', p_event.event_type, 'organization_reference', p_event.organization_reference),
    'resolved', 1, now()
  );
  return 'applied';
end;
$$;

revoke all on function public.gridex_try_publish_ops_invoice_notice(public.ops_webhook_events) from public, anon, authenticated, service_role;

do $migration$
declare
  webhook text := pg_get_functiondef('public.apply_ops_domain_event_v2(text,text,text,text,timestamptz,text,jsonb,text,text,text,text,text,text,text,text,text,text,text)'::regprocedure);
  projection text := pg_get_functiondef('public.gridex_try_project_ops_invoice_event(uuid)'::regprocedure);
  event_types text := $old$if p_event_type in ('invoice.paid', 'invoice.disputed') then$old$;
  generic_notice text := $old$if v_invoice_status is null and nullif(trim(p_notification_title), '') is not null$old$;
  projection_dispatch text := $old$  if not event.signature_valid or event.event_type not in ('invoice.paid', 'invoice.disputed')$old$;
  with_availability text := $new$  if event.event_type = 'invoice.sent' and event.invoice_projection_user_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ops-invoice-customer:' || event.invoice_projection_user_id::text, 174035));
    select * into strict event from public.ops_webhook_events where id = p_event_row;
    if event.invoice_projection_state is distinct from 'waiting_for_invoice' then return event.invoice_projection_state; end if;
    state := public.gridex_try_publish_ops_invoice_notice(event);
    if state = 'waiting_for_invoice' then return state; end if;
    update public.ops_webhook_events
    set invoice_projection_state = state,
        invoice_projected_at = case when state = 'applied' then now() else null end,
        handling_note = 'invoice_projection:' || state,
        invoice_projection_notice = null,
        notification_created = notification_created or state = 'applied'
    where id = p_event_row;
    return state;
  end if;
  if not event.signature_valid or event.event_type not in ('invoice.paid', 'invoice.disputed')$new$;
begin
  if strpos(webhook, event_types) = 0 or strpos(webhook, generic_notice) = 0 or strpos(projection, projection_dispatch) = 0 then
    raise exception 'Invoice webhook or projection changed before availability upgrade';
  end if;
  execute replace(projection, projection_dispatch, with_availability);
  webhook := replace(webhook, event_types, $new$if p_event_type in ('invoice.sent', 'invoice.paid', 'invoice.disputed') then$new$);
  execute replace(webhook, generic_notice, $new$if p_event_type <> 'invoice.created' and v_invoice_status is null and nullif(trim(p_notification_title), '') is not null$new$);
end;
$migration$;

commit;
