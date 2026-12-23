begin;

-- Keep the existing owner policies. Console access alone cannot read or
-- administer another customer's support case, including through the notes RPC.
create function public.gridex_my_support_access_v1()
returns boolean language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null then false else
    public.gridex_my_has_permission_v1('support_tickets.manage') or (
      public.gridex_my_has_permission_v1('admin.access') and (
        public.gridex_my_has_permission_v1('support.access') or exists (
          select 1 from public.user_roles
          where user_id = auth.uid() and role in ('admin','super_admin')
            and company_id is null and is_active is true
            and (status is null or status = 'active')
        )
      )
    )
  end
$$;
revoke all on function public.gridex_my_support_access_v1() from public, anon;
grant execute on function public.gridex_my_support_access_v1() to authenticated;

alter policy customer_support_tickets_admin_select on public.customer_support_tickets
  to authenticated using ((select public.gridex_my_support_access_v1()));
alter policy customer_support_tickets_admin_update on public.customer_support_tickets
  to authenticated using ((select public.gridex_my_support_access_v1()))
  with check ((select public.gridex_my_support_access_v1()));
alter policy customer_support_messages_admin_select on public.customer_support_messages
  to authenticated using ((select public.gridex_my_support_access_v1()));
alter policy customer_support_messages_admin_insert on public.customer_support_messages
  to authenticated with check ((select public.gridex_my_support_access_v1()));

create or replace function public.gridex_save_local_support_note(p_ticket uuid, p_operation uuid, p_body text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  note public.customer_support_messages%rowtype;
  body_text text := btrim(p_body);
begin
  if actor is null or public.gridex_my_support_access_v1() is not true then raise exception 'Missing support permission' using errcode = '42501'; end if;
  if p_operation is null or body_text is null or length(body_text) not between 1 and 4000 then
    raise exception 'Invalid local support note' using errcode = '22023';
  end if;

  perform 1 from public.customer_support_tickets where id = p_ticket for update;
  if not found then return null; end if;

  insert into public.customer_support_messages (id, ticket_id, sender_user_id, sender_type, body, is_internal_note)
  values (p_operation, p_ticket, actor, 'agent', body_text, true)
  on conflict (id) do nothing returning id into note.id;
  if not found then
    select * into strict note from public.customer_support_messages where id = p_operation;
    if note.ticket_id = p_ticket and note.sender_user_id = actor and note.body = body_text and note.is_internal_note then
      return note.id;
    end if;
    raise exception 'Operation already used for another note' using errcode = '23505';
  end if;

  update public.customer_support_tickets
  set assigned_user_id = coalesce(assigned_user_id, actor),
      status = case when status = 'open' then 'waiting_on_internal' else status end,
      updated_at = now()
  where id = p_ticket;
  return note.id;
end;
$$;

revoke all on function public.gridex_save_local_support_note(uuid, uuid, text) from public, anon;
grant execute on function public.gridex_save_local_support_note(uuid, uuid, text) to authenticated;

commit;
