begin;

alter table public.portal_onboarding_jobs
  add column invitation_nonce uuid unique,
  add column invitation_auth_user_id uuid,
  add constraint portal_onboarding_invitation_binding_check check (
    invitation_auth_user_id is null or
    (invitation_nonce is not null and (auth_user_id is null or auth_user_id = invitation_auth_user_id))
  );

create index portal_onboarding_jobs_invitation_auth_user_idx
on public.portal_onboarding_jobs (invitation_auth_user_id)
where invitation_auth_user_id is not null and status <> 'completed';

-- Only the Auth invitation transition can turn a reserved nonce into proof.
-- A regular signup or an edit to customer-controlled Auth metadata cannot do so.
create function public.gridex_capture_portal_invitation_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare nonce_text text;
begin
  if new.invited_at is null or new.raw_user_meta_data->>'source' is distinct from 'gridex_website_application' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.invited_at is not null or old.email_confirmed_at is not null then return new; end if;
  end if;
  nonce_text := new.raw_user_meta_data->>'gridex_portal_invitation';
  if nonce_text is null or nonce_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return new;
  end if;

  update public.portal_onboarding_jobs
  set invitation_auth_user_id = new.id,
      updated_at = now(),
      next_attempt_at = case
        when status = 'pending' and last_error = 'existing_auth_user_requires_login' then coalesce(next_attempt_at, now())
        else next_attempt_at end
  where invitation_nonce = nonce_text::uuid
    and lower(email) = lower(new.email)
    and invitation_auth_user_id is null
    and (auth_user_id is null or auth_user_id = new.id)
    and status in ('pending', 'processing', 'retryable_failure');
  return new;
end $$;

revoke all on function public.gridex_capture_portal_invitation_v1() from public, anon, authenticated;
create trigger gridex_capture_portal_invitation
after insert or update of invited_at on auth.users
for each row execute function public.gridex_capture_portal_invitation_v1();

commit;
