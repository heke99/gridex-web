-- The projection upgrade matches two literal fragments of the August webhook.
-- Normalize only the known compact installation. The next migration retains
-- its own source checks for every installation, including fresh replays.
do $compat$
declare
  target regprocedure := 'public.apply_ops_domain_event_v2(text,text,text,text,timestamptz,text,jsonb,text,text,text,text,text,text,text,text,text,text,text)'::regprocedure;
  definition text;
begin
  if (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc where oid = target)
      is distinct from '7a52748e2c93ece03db28cf99a7fd80fe275ab9cd387e26cfc9a3189c9304aab' then
    return;
  end if;
  definition := pg_get_functiondef(target);
  definition := replace(definition, $compact$
    if p_event_type='invoice.paid' then v_invoice_status:='paid'; elsif p_event_type='invoice.disputed' then v_invoice_status:='disputed'; else v_invoice_status:=null; end if;
    if v_invoice_status is not null and nullif(trim(p_related_entity_id),'') is not null then
      update public.customer_invoices set status=v_invoice_status, paid_at=case when v_invoice_status='paid' then coalesce(paid_at,p_created_at) else paid_at end, raw_payload=coalesce(raw_payload,'{}'::jsonb)||jsonb_build_object('last_ops_webhook',p_payload), updated_at=now()
      where v_user_id is not null and user_id=v_user_id and (external_invoice_ref=trim(p_related_entity_id) or invoice_number=trim(p_related_entity_id));
    end if;
    if nullif(trim(p_notification_title),'') is not null and nullif(trim(p_notification_body),'') is not null then$compact$, $formatted$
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

    if nullif(trim(p_notification_title), '') is not null and nullif(trim(p_notification_body), '') is not null then$formatted$);
  definition := replace(definition,
    $compact$return query select 'applied'::text,false,null::bigint,v_notification_created;$compact$,
    $formatted$return query select 'applied'::text, false, null::bigint, v_notification_created;$formatted$);
  execute definition;
  if (select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') from pg_proc where oid = target)
      is distinct from '398c957c758882411ee199e3e5d63352cb01801f2f6ce82b2b5cc29ad0f1a0c0' then
    raise exception 'Unexpected invoice webhook after formatting';
  end if;
end;
$compat$;
