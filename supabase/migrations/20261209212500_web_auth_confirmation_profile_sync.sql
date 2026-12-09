begin;

-- Queue customer profile sync in the same transaction as the Auth change.
-- The signup source only scopes local profile maintenance. It grants no access.
create function public.gridex_queue_web_auth_confirmation_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare otp_type text;
begin
  if new.email_confirmed_at is null or nullif(btrim(new.email), '') is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.email is not distinct from new.email and old.email_confirmed_at is not distinct from new.email_confirmed_at then
      return new;
    end if;
    if old.email_confirmed_at is not null and old.email is distinct from new.email then
      otp_type := 'email_change';
    end if;
  end if;
  if coalesce(new.raw_user_meta_data->>'source', '') not in ('gridex_web_registration', 'gridex_website_application')
    and not exists (select 1 from public.customer_profiles p where p.user_id = new.id)
    and not exists (select 1 from public.portal_onboarding_jobs j
      where j.status <> 'completed' and (j.auth_user_id = new.id or j.invitation_auth_user_id = new.id)) then
    return new;
  end if;
  perform public.gridex_enqueue_auth_profile_v1(new.id, coalesce(otp_type, 'email'));
  return new;
end $$;

revoke all on function public.gridex_queue_web_auth_confirmation_v1() from public, anon, authenticated;
create trigger gridex_queue_web_auth_confirmation
after insert or update of email, email_confirmed_at on auth.users
for each row execute function public.gridex_queue_web_auth_confirmation_v1();

-- Recover known customer confirmations that predate the trigger and missed the web callback.
insert into public.auth_profile_sync_jobs(user_id, email, otp_type, status, next_attempt_at)
select u.id, u.email, 'email', 'pending', now()
from auth.users u
left join public.customer_profiles p on p.user_id = u.id
where u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null
  and (p.user_id is not null
    or u.raw_user_meta_data->>'source' in ('gridex_web_registration', 'gridex_website_application')
    or exists (select 1 from public.portal_onboarding_jobs j
      where j.status <> 'completed' and (j.auth_user_id = u.id or j.invitation_auth_user_id = u.id)))
  and (p.email is distinct from u.email or p.email_verified_at is distinct from u.email_confirmed_at)
on conflict (user_id) do nothing;

commit;
