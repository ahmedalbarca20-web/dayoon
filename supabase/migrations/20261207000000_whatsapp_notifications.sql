alter table public.transactions
  add column if not exists expires_on date;

create table if not exists public.whatsapp_notification_events (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  event_type text not null check (event_type in ('activation', 'reminder', 'payment')),
  transaction_id text not null,
  person_id text not null,
  status text not null check (status in ('sending', 'sent', 'failed')),
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.whatsapp_notification_events enable row level security;

revoke all on public.whatsapp_notification_events from anon, authenticated;

create index if not exists whatsapp_notification_events_person_id_idx
  on public.whatsapp_notification_events (person_id);
