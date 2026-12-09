begin;

alter table public.customer_portal_write_outbox
  add column profile_write_receipt jsonb;

alter table public.customer_portal_write_outbox
  drop constraint customer_portal_write_outbox_operation_type_check;

alter table public.customer_portal_write_outbox
  add constraint customer_portal_write_outbox_operation_type_check check (operation_type in (
    'customer_event','notification_read','profile_update','customer_sync',
    'customer_portal_sync','move_out','facility_data_update','privacy_request','profile_projection'
  )),
  add constraint customer_portal_outbox_profile_receipt_check check (
    profile_write_receipt is null or (operation_type = 'profile_projection' and jsonb_typeof(profile_write_receipt) = 'object')
  );

commit;
