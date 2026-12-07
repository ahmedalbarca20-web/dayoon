alter table public.offices
  add column if not exists whatsapp_reminder_message text;

update public.offices
set whatsapp_reminder_message =
  'مرحباً {name}، نذكّرك بأن موعد استحقاق الدين بتاريخ {expiry}. مبلغ الدين: {amount}، والرصيد المتبقي: {balance}.'
where whatsapp_reminder_message is null;

alter table public.offices
  alter column whatsapp_reminder_message
  set default 'مرحباً {name}، نذكّرك بأن موعد استحقاق الدين بتاريخ {expiry}. مبلغ الدين: {amount}، والرصيد المتبقي: {balance}.';

alter table public.whatsapp_notification_events
  drop constraint if exists whatsapp_notification_events_status_check;

alter table public.whatsapp_notification_events
  add constraint whatsapp_notification_events_status_check
  check (status in ('sending', 'sent', 'failed', 'opened'));
