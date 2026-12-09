begin;

alter table public.website_checkout_contexts
  add column attempt_hash text,
  add column token_nonce uuid,
  add column token_key_id text,
  add constraint website_checkout_context_attempt_shape check (
    (attempt_hash is null and token_nonce is null and token_key_id is null)
    or (attempt_hash is not null and attempt_hash ~ '^[0-9a-f]{64}$' and token_nonce is not null
      and token_key_id is not null and length(token_key_id) between 1 and 100)
  );

create unique index website_checkout_context_attempt on public.website_checkout_contexts(attempt_hash)
  where attempt_hash is not null;

create function public.gridex_prepare_checkout_handoff(
  p_attempt_hash text, p_token_nonce uuid, p_token_key_id text, p_token_hash text, p_context jsonb
)
returns table(token_nonce uuid, token_key_id text, token_hash text, public_context jsonb, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  receipt public.website_checkout_contexts%rowtype;
  saved_at timestamptz;
begin
  if p_attempt_hash is null or p_attempt_hash !~ '^[0-9a-f]{64}$'
    or p_token_nonce is null or p_token_key_id is null or length(p_token_key_id) not between 1 and 100
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_context) is distinct from 'object' then
    raise exception 'Invalid checkout handoff' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('website-checkout-handoff:' || p_attempt_hash, 559103));
  saved_at := clock_timestamp();
  select * into receipt from public.website_checkout_contexts c where c.attempt_hash = p_attempt_hash for update;
  if found and receipt.expires_at > saved_at then
    return query select receipt.token_nonce, receipt.token_key_id, receipt.token_hash, receipt.public_context, receipt.expires_at;
    return;
  end if;
  delete from public.website_checkout_contexts c where c.attempt_hash = p_attempt_hash;
  insert into public.website_checkout_contexts (attempt_hash, token_nonce, token_key_id, token_hash, public_context, created_at, expires_at)
  values (p_attempt_hash, p_token_nonce, p_token_key_id, p_token_hash, p_context, saved_at, saved_at + interval '24 hours')
  returning * into receipt;
  return query select receipt.token_nonce, receipt.token_key_id, receipt.token_hash, receipt.public_context, receipt.expires_at;
end;
$$;

revoke all on function public.gridex_prepare_checkout_handoff(text, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_prepare_checkout_handoff(text, uuid, text, text, jsonb) to service_role;

commit;
