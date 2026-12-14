begin;

-- One tenant (Gridex Web). These are sources of inquiries, not OPS companies.
create table public.support_referral_codes (
  id uuid primary key default gen_random_uuid(),
  company_name text not null check (length(btrim(company_name)) between 1 and 120),
  referrer text not null default '' check (length(referrer) <= 100),
  active boolean not null default true,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  changed_at timestamptz,
  changed_by uuid
);
create unique index support_referral_identity on public.support_referral_codes
  (lower(company_name), lower(referrer));
create index support_referral_newest on public.support_referral_codes (created_at desc, id desc);
alter table public.support_referral_codes enable row level security;
revoke all on public.support_referral_codes from public, anon, authenticated, service_role;
grant select, update(active, revision, changed_at, changed_by) on public.support_referral_codes to service_role;
create policy support_referrals_service on public.support_referral_codes for all to service_role
  using (true) with check (true);

-- A repeated creation (including simultaneous clicks) opens the original code.
-- Never change its attribution or silently reactivate a paused one.
create function public.gridex_register_referral_v1(p_company text, p_referrer text, p_actor uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  company text := btrim(regexp_replace(p_company, '[[:space:]]+', ' ', 'g'));
  person text := btrim(regexp_replace(coalesce(p_referrer, ''), '[[:space:]]+', ' ', 'g'));
  code uuid;
begin
  insert into public.support_referral_codes(company_name,referrer,created_by)
    values(company,person,p_actor)
    on conflict (lower(company_name),lower(referrer)) do nothing returning id into code;
  if code is null then
    select id into strict code from public.support_referral_codes
      where lower(company_name) = lower(company) and lower(referrer) = lower(person);
  end if;
  return code;
end $$;

create index support_referral_inquiries on public.customer_support_tickets
  ((metadata->>'referral_id'), created_at desc, id desc)
  where user_id is null and metadata->>'source' = 'public_kundservice_form';

create view public.support_referral_summary with (security_invoker = true) as
  select r.id,r.company_name,r.referrer,r.active,r.revision,r.created_at,
    r.company_name || ' ' || r.referrer as search_label,
    (select count(*) from public.customer_support_tickets t
      where t.user_id is null and t.metadata->>'source' = 'public_kundservice_form'
        and t.metadata->>'referral_id' = r.id::text) as inquiry_count
  from public.support_referral_codes r;
revoke all on public.support_referral_summary from public, anon, authenticated, service_role;
grant select on public.support_referral_summary to service_role;

-- A callback uses the existing anonymous inbox, without the email receipt
-- that promises an email reply even when the visitor asked for a phone call.
create unique index support_callback_operation on public.customer_support_tickets
  ((metadata->>'client_request_id'))
  where user_id is null and category = 'referral_callback';

create function public.gridex_create_callback_v1(
  p_operation uuid, p_code uuid, p_name text, p_phone text, p_email text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  partner public.support_referral_codes%rowtype;
  prior public.customer_support_tickets%rowtype;
  ticket uuid;
  request_text text := case when p_phone is not null then 'Jag vill bli uppringd av Gridex.'
    else 'Jag vill att Gridex kontaktar mig via e-post.' end;
begin
  if p_operation is null or p_code is null or p_name is null or length(btrim(p_name)) not between 1 and 120
    or num_nonnulls(p_phone,p_email) <> 1
    or (p_phone is not null and p_phone !~ '^[+]?[0-9]{7,15}$')
    or (p_email is not null and (length(p_email) > 320 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'))
  then raise exception 'invalid_callback' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
  select * into prior from public.customer_support_tickets
    where user_id is null and category = 'referral_callback' and metadata->>'client_request_id' = p_operation::text;
  if found then
    if prior.metadata->>'referral_id' is distinct from p_code::text
      or prior.metadata->>'customer_name' is distinct from p_name
      or prior.metadata->>'customer_email' is distinct from p_email
      or prior.metadata->>'customer_phone' is distinct from p_phone
    then raise exception 'idempotency_conflict' using errcode = '22023'; end if;
    return prior.id;
  end if;

  -- Resolve the attribution at submission, including forms opened before a pause.
  select * into partner from public.support_referral_codes where id = p_code and active for share;
  if not found then raise exception 'referral_unavailable' using errcode = '22023'; end if;

  insert into public.customer_support_tickets(user_id,subject,description,category,priority,status,metadata)
    values(null,case when p_phone is not null then 'Önskar bli uppringd' else 'Önskar kontakt via e-post' end,
      request_text,'referral_callback','normal','open',jsonb_build_object(
        'source','public_kundservice_form','client_request_id',p_operation,
        'customer_name',p_name,'customer_phone',p_phone,'customer_email',p_email,
        'referral_id',partner.id,'referral_company',partner.company_name,'referral_person',partner.referrer
      )) returning id into ticket;
  insert into public.customer_support_messages(ticket_id,sender_user_id,sender_type,body)
    values(ticket,null,'customer',request_text);
  return ticket;
end $$;

revoke all on function public.gridex_register_referral_v1(text,text,uuid),
  public.gridex_create_callback_v1(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.gridex_register_referral_v1(text,text,uuid),
  public.gridex_create_callback_v1(uuid,uuid,text,text,text) to service_role;
commit;
