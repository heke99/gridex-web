begin;

alter table public.customer_portal_write_outbox add column move_out_receipt jsonb;
alter table public.customer_portal_write_outbox add constraint portal_outbox_move_out_receipt_check check (
  move_out_receipt is null or
  (operation_type = 'move_out' and status = 'completed' and jsonb_typeof(move_out_receipt) = 'object')
);

commit;
