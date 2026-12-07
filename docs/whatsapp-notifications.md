# WhatsApp notifications and manual reminders

The reminders page uses WhatsApp click-to-chat links. It does not need a
WhatsApp API token: the user opens a prefilled chat, presses Send in WhatsApp,
then confirms the send in the application. This keeps the account in its normal
WhatsApp app and does not send anything automatically.

## Database setup

Apply these migrations to the Supabase project, in order:

1. `supabase/migrations/20261207000000_whatsapp_notifications.sql`
   adds `transactions.expires_on` and the private
   `whatsapp_notification_events` log.
2. `supabase/migrations/20261207010000_manual_whatsapp_reminders.sql`
   adds the per-office reminder text and allows the `opened` status.

## Use manual reminders

For the Vercel reminder endpoint, set `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` in Vercel. These are server-side Supabase settings;
the manual WhatsApp link does not require Meta API credentials. Never expose
the service-role key in a `VITE_` variable. For local testing, use `vercel dev`
because the Vite-only server does not run Vercel API functions.

1. Enter customer phone numbers with their country code (for example,
   `+964...`); the number must be able to receive WhatsApp messages.
2. When recording a debt, set its optional expiry date.
3. Open **تذكيرات الاستحقاق**. The page lists unpaid debts expiring today through
   the next three days.
4. In **الإعدادات**, edit the reminder text. Available placeholders are
   `{name}`, `{expiry}`, `{amount}`, and `{balance}`.
5. Press **فتح رسالة واتساب**, then press Send in WhatsApp. Return to the app
   and press **تأكيد الإرسال**. The event is logged in
   `whatsapp_notification_events`; the application cannot verify delivery from
   a `wa.me` link.

Each debt reminder uses a unique event key, so a confirmed reminder is not
offered for sending again. An `opened` event means WhatsApp was opened, not
that a message was sent.

## Optional API notifications

Activation and payment notifications still use Meta WhatsApp Cloud API. To
enable those messages, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`,
`WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_ACTIVATION_TEMPLATE`, and
`WHATSAPP_PAYMENT_TEMPLATE` in Vercel. The reminder page itself does not use
these credentials. Never expose a service-role key or WhatsApp access token in
a `VITE_` variable.
