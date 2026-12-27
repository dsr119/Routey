# Deploying Phases 2 to 4

The live demo runs on Supabase with the app connecting as `routey_app`, and
row level security is on for every table. Migrations 0006 to 0008 add new
tables, so they need the same setup before this code goes live.

## 1. Run the migrations

`npm run db:migrate` with `DATABASE_URL` pointing at the Supabase database
(as the postgres user, not `routey_app`). It applies:

- `0006_field_tools.sql`: crew notes, problem reports, receipts, photos, checklists
- `0007_billing.sql`: estimates, service plans, sync log, billing columns
- `0008_office.sql`: booking slots and appointments, messages, job schedules, tags

## 2. Give `routey_app` the new tables

```sql
do $$
declare t text;
begin
  foreach t in array array[
    'crew_notes', 'problem_reports', 'receipts', 'photos', 'checklist_items', 'checklist_checks',
    'estimates', 'estimate_lines', 'service_plans', 'sync_log',
    'time_slots', 'appointments', 'messages'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy routey_app_all on %I for all to routey_app using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on %I to routey_app', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to routey_app;
```

Match the policy name and shape to the ones already on the older tables if
they differ.

## 3. Environment variables (all optional)

| Variable | Turns on |
| --- | --- |
| `CRON_SECRET` | The daily job: plan invoices, late fees, reminders, tomorrow's repeating routes. Vercel Cron calls `/api/cron/daily` at 11:00 UTC (6 AM Eastern) from `vercel.json`. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Online pay, bank payments, saved cards, card reader. Add `payment_intent.succeeded` to the webhook's events. |
| `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_ENVIRONMENT` | QuickBooks Online sync. Redirect URI: `<APP_URL>/api/quickbooks/callback`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Every email: estimates, reminders, booking, group email, on-the-way. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PHOTO_BUCKET` | Photos in Supabase Storage instead of the database. |
| `GOOGLE_MAPS_API_KEY` | Address lookup, route optimizing, and the map view on All jobs. |

Without a key, each feature says it isn't set up yet instead of failing.

## Notes

- A late fee added after an invoice already went to QuickBooks isn't sent
  over again; fix that invoice in QuickBooks by hand.
- The daily job is safe to run twice: plans move to their next date before
  billing, late fees are added once, and routes skip jobs already on them.
