begin;

-- The original mobile and message migrations seed only the permission-column
-- layout. Register missing definitions on name/key installations without
-- changing any existing definition or assigning permissions to roles.
do $$
declare
  item record;
begin
  if exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'permissions' and column_name = 'permission') then
    return;
  end if;

  for item in select * from (values
    ('mobile_config.read', 'Read app configuration and history'),
    ('mobile_config.write', 'Create and preview app configuration drafts'),
    ('mobile_config.publish', 'Publish app configuration drafts'),
    ('mobile_config.restore', 'Restore a previous app configuration'),
    ('customer_messages.read', 'Read customer message previews and delivery status'),
    ('customer_messages.draft', 'Create and preview customer message drafts'),
    ('customer_messages.publish_one', 'Schedule a message to one customer'),
    ('customer_messages.publish_bulk', 'Schedule a message to the selected customer audience')
  ) as required(code, label) loop
    insert into public.permissions(name, key, description)
    values (item.code, item.code, item.label)
    on conflict do nothing;

    if not exists (select 1 from public.permissions where coalesce(key, name) = item.code) then
      raise exception 'Conflicting permission definition for %', item.code;
    end if;
  end loop;
end;
$$;

commit;
