begin;

alter table public.customer_signup_orders
  add column cis_signing_email_status text check (cis_signing_email_status in ('queued', 'sent', 'delivered', 'failed', 'cancelled')),
  add column cis_signing_email_updated_at timestamptz,
  add column cis_signing_email_action_id uuid,
  add column cis_signing_email_event_ref text;

create function public.gridex_decide_cis_action_v1(p_action_id uuid, p_operation text, p_actor uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  action public.cis_sync_actions%rowtype;
  order_row public.customer_signup_orders%rowtype;
  decision_key text;
  new_action_id uuid;
  new_type text;
  reason text := nullif(btrim(p_reason), '');
  action_time timestamptz := now();
begin
  if p_operation is null or p_operation not in ('retry', 'resend_signature', 'cancel') or p_actor is null
     or reason is null or length(reason) > 240 then
    raise exception 'Invalid CIS decision' using errcode = '22023';
  end if;
  select * into action from public.cis_sync_actions where id = p_action_id and provider_key = 'cis' for update;
  if not found then raise exception 'CIS action was not found' using errcode = 'P0002'; end if;

  if p_operation = 'cancel' then
    if action.status = 'cancelled' then return jsonb_build_object('ok', true, 'createdActionId', null); end if;
    if action.status not in ('queued', 'failed', 'dead_letter') then
      raise exception 'CIS action cannot be cancelled in its current state' using errcode = '55000';
    end if;
    update public.cis_sync_actions set status = 'cancelled', next_retry_at = null,
      last_error = reason, updated_at = action_time where id = action.id;
    if action.action_type = 'resend_signature_email' then
      update public.customer_signup_orders set cis_signing_email_status = 'cancelled', cis_signing_email_updated_at = action_time
        where id = action.signup_order_id and cis_signing_email_action_id = action.id and cis_signing_email_status = 'queued';
    end if;
  else
    -- The source row is the operator's decision target. A new deliberate retry
    -- uses the resulting action as its target, which gives it a distinct key.
    decision_key := 'cis:' || p_operation || ':' || action.id::text;
    select id into new_action_id from public.cis_sync_actions where idempotency_key = decision_key;
    if found then return jsonb_build_object('ok', true, 'createdActionId', new_action_id); end if;
    if p_operation = 'retry' and action.status not in ('failed', 'dead_letter') then
      raise exception 'CIS action cannot be retried in its current state' using errcode = '55000';
    end if;
    if p_operation = 'retry' and action.next_retry_at > action_time then
      raise exception 'CIS action is waiting before its next retry' using errcode = '55000';
    end if;
    new_type := case when p_operation = 'resend_signature' then 'resend_signature_email' else action.action_type end;
    if new_type = 'resend_signature_email' then
      select * into order_row from public.customer_signup_orders where id = action.signup_order_id for update;
      if not found or order_row.signing_status = 'signed' or order_row.status not in ('signature_email_sent', 'waiting_for_signature') then
        raise exception 'No pending signature request for this CIS order' using errcode = '55000';
      end if;
      if order_row.cis_signing_email_status = 'queued' and order_row.cis_signing_email_action_id is not null
        and not (order_row.cis_signing_email_action_id = action.id and action.status in ('failed', 'dead_letter')) then
        raise exception 'A signature email is already queued for this order' using errcode = '55000';
      end if;
    end if;
    insert into public.cis_sync_actions(signup_order_id, agreement_id, user_id, action_type, status, provider_key, idempotency_key, request_payload)
    values (action.signup_order_id, action.agreement_id, action.user_id, new_type, 'queued', 'cis', decision_key,
      action.request_payload || jsonb_build_object('operation', p_operation, 'previousActionId', action.id))
    returning id into new_action_id;
    if new_type = 'resend_signature_email' then
      update public.customer_signup_orders set cis_signing_email_status = 'queued',
        cis_signing_email_updated_at = action_time, cis_signing_email_action_id = new_action_id,
        cis_signing_email_event_ref = null where id = order_row.id;
    end if;
  end if;

  insert into public.customer_agreement_events(user_id, agreement_id, signup_order_id, event_type, summary, payload, source, created_by)
  values (action.user_id, action.agreement_id, action.signup_order_id,
    case p_operation when 'cancel' then 'cis_sync_cancelled'
      when 'resend_signature' then 'cis_signature_email_resend_queued' else 'cis_sync_retry_queued' end,
    reason, jsonb_build_object('operation', p_operation, 'actionId', action.id, 'previousStatus', action.status,
      'createdActionId', new_action_id, 'actorId', p_actor, 'reason', reason), 'admin', p_actor);
  return jsonb_build_object('ok', true, 'createdActionId', new_action_id);
end $$;

create function public.gridex_record_cis_signing_email_v1(p_order_id uuid, p_status text, p_action_id uuid, p_occurred_at timestamptz, p_reference text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  order_row public.customer_signup_orders%rowtype;
  action public.cis_sync_actions%rowtype;
  event_time timestamptz := coalesce(p_occurred_at, now());
begin
  if p_status is null or p_status not in ('sent', 'delivered', 'failed') or event_time > now() + interval '10 minutes' then
    raise exception 'Invalid CIS email result' using errcode = '22023';
  end if;
  if p_action_id is not null then
    select * into action from public.cis_sync_actions where id = p_action_id and signup_order_id = p_order_id
      and provider_key = 'cis' and action_type = 'resend_signature_email' for update;
    if not found then raise exception 'CIS email action does not match its order' using errcode = 'P0002'; end if;
  end if;
  select * into order_row from public.customer_signup_orders where id = p_order_id for update;
  if not found then raise exception 'Signup order not found' using errcode = 'P0002'; end if;
  if (p_action_id is not null and p_action_id is distinct from order_row.cis_signing_email_action_id)
    or (p_action_id is null and order_row.cis_signing_email_action_id is not null)
    or order_row.cis_signing_email_updated_at > event_time
    or order_row.cis_signing_email_status = 'delivered'
    or (order_row.cis_signing_email_status = p_status and (p_occurred_at is null or
      order_row.cis_signing_email_updated_at = event_time or
      (p_reference is not null and p_reference = order_row.cis_signing_email_event_ref))) then
    return jsonb_build_object('applied', false, 'status', order_row.status);
  end if;

  update public.customer_signup_orders set cis_signing_email_status = p_status, cis_signing_email_updated_at = event_time,
    cis_signing_email_event_ref = p_reference,
    signing_email_last_sent_at = case when p_status = 'sent' then greatest(signing_email_last_sent_at, event_time)
      else signing_email_last_sent_at end where id = p_order_id;
  if p_action_id is not null and action.status <> 'cancelled' then
    update public.cis_sync_actions set
      status = case when p_status = 'failed' then 'failed'::public.gridex_cis_action_status else 'success'::public.gridex_cis_action_status end,
      response_payload = response_payload || jsonb_build_object('delivery_status', p_status, 'delivery_reference', p_reference, 'delivery_at', event_time),
      last_error = case when p_status = 'failed' then 'CIS reported a delivery failure' else null end,
      next_retry_at = null, updated_at = now() where id = p_action_id;
  end if;
  insert into public.customer_agreement_events(user_id, agreement_id, signup_order_id, event_type, payload, source)
  values (order_row.user_id, order_row.agreement_id, p_order_id, 'cis_signature_email_' || p_status,
    jsonb_build_object('actionId', p_action_id, 'deliveryReference', p_reference, 'occurredAt', event_time), 'cis');
  return jsonb_build_object('applied', true, 'status', order_row.status);
end $$;

create function public.gridex_apply_cis_order_status_v1(p_order_id uuid, p_status public.gridex_signup_order_status,
  p_cis_status text, p_customer_reference text, p_contract_reference text, p_summary text)
returns public.gridex_signup_order_status language plpgsql security definer set search_path = '' as $$
declare order_row public.customer_signup_orders%rowtype;
begin
  select * into order_row from public.customer_signup_orders where id = p_order_id for update;
  if not found then raise exception 'Signup order not found' using errcode = 'P0002'; end if;
  if order_row.status = p_status
    or (order_row.status in ('signed', 'activation_pending', 'active') and p_status in ('waiting_for_cis', 'waiting_for_signature'))
    or (order_row.status in ('activation_pending', 'active') and p_status = 'signed')
    or (order_row.status = 'active' and p_status = 'activation_pending') then
    return order_row.status;
  end if;
  perform public.gridex_apply_signup_order_status(p_order_id, p_status, p_cis_status, p_customer_reference, p_contract_reference,
    'cis_' || p_cis_status, p_summary, '{}'::jsonb, true);
  return p_status;
end $$;

revoke all on function public.gridex_decide_cis_action_v1(uuid,text,uuid,text),
  public.gridex_record_cis_signing_email_v1(uuid,text,uuid,timestamptz,text),
  public.gridex_apply_cis_order_status_v1(uuid,public.gridex_signup_order_status,text,text,text,text) from public, anon, authenticated;
grant execute on function public.gridex_decide_cis_action_v1(uuid,text,uuid,text),
  public.gridex_record_cis_signing_email_v1(uuid,text,uuid,timestamptz,text),
  public.gridex_apply_cis_order_status_v1(uuid,public.gridex_signup_order_status,text,text,text,text) to service_role;

commit;
