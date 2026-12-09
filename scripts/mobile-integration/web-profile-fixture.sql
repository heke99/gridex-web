begin;

alter table public.customer_profiles
  add column if not exists contract_customer_ref text,
  add column if not exists onboarding_state text not null default 'pending_verification',
  add column if not exists first_name text,
  add column if not exists last_name text,
  add column if not exists phone text,
  add column if not exists language_code text not null default 'sv',
  add column if not exists updated_at timestamptz not null default now();

update public.customer_profiles
set onboarding_state = 'verified'
where customer_number is not null or external_customer_id is not null;

-- The OPS-only replay lacks Web's service-role outbox. The stack applies the
-- actual Web projection migration to this baseline before exercising writes.
create table if not exists public.customer_portal_write_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_type text not null check (operation_type in ('customer_event', 'notification_read', 'profile_update')),
  idempotency_key text not null unique,
  identity jsonb not null,
  payload jsonb not null,
  payload_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  attempt_count integer not null default 0,
  max_attempts integer not null default 8,
  next_attempt_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  completed_at timestamptz,
  dead_letter_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.customer_portal_write_outbox enable row level security;
revoke all on public.customer_portal_write_outbox from public, anon, authenticated;
grant select, insert, update on public.customer_portal_write_outbox to service_role;

commit;
