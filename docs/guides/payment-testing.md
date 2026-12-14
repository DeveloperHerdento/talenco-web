# Testing the payment flow — step by step

Checklist to run the current full-payment flow end to end: talenco-web → payment-service → Xendit
(test mode). Background and architecture live in [`../architecture/payment-flow.md`](../architecture/payment-flow.md). Do these in order —
each step depends on the one before it.

## 1. Run the DB migration

Against your Supabase project, in the SQL editor (**Dashboard → SQL Editor → New query**).

If this is a **fresh Supabase project** — `registrations` doesn't exist yet — run this script:

```sql
create extension if not exists "pgcrypto";

create table registrations (
  id              uuid primary key default gen_random_uuid(),
  access_token    uuid not null default gen_random_uuid(),
  email           text not null,
  full_name       text not null,
  phone           text not null,
  line_id         text not null,
  current_status  text not null,
  university      text not null,
  major           text not null,
  job_title       text,
  english_level   text not null,
  studied_abroad  boolean not null default false,
  overseas_work   boolean not null default false,
  reasons         text[] not null default '{}',
  career_goal     text not null,
  hear_about      text not null,
  next_step       text not null,
  locale          text not null default 'ja',
  status          text not null default 'pending',  -- pending | paid | failed
  created_at      timestamptz not null default now()
);

create unique index registrations_email_idx on registrations (lower(email))
  where status != 'failed';

create unique index registrations_access_token_idx on registrations (access_token);

alter table registrations
  add column scheme            text,                -- 'online' | 'onsite'
  add column payment_type      text,                -- 'full' (new checkouts); 'installment' only on legacy rows
  add column expected_amount   int,                 -- read by /my; no longer written
  add column expected_currency text,                -- read by /my; no longer written
  add column display_amount    int,                 -- JPY shown to the applicant, set at checkout
  add column paid_at           timestamptz;
```

If `registrations` **already exists**, run only the `alter table` block (`add column if not exists`
is safe to repeat); running `create table registrations` again errors.

Projects created before the payment-service migration may still have `xendit_session_id`,
`xendit_session_expires_at`, `xendit_payment_id` and `balance_*` columns. Nothing reads or writes
them any more; they are harmless to leave. See [`../architecture/database.md`](../architecture/database.md) §4.

You do not need Row Level Security for any of this — see `../architecture/payment-flow.md` → "Security decisions".

## 1b. payment-service mirror

Payment state is mirrored from payment-service events. Run once:

```sql
alter table registrations
  add column if not exists payment_order_id  text unique,
  add column if not exists payment_status    text,
  add column if not exists payment_version   int not null default 0,
  add column if not exists installments_paid int not null default 0;

create table if not exists processed_payment_events (
  id          text primary key,
  received_at timestamptz not null default now()
);
```

## 1c. Legacy installment tables

`/admin` still reads `installment_plans` and `installments` (read-only history of the retired
installment path). Create them even on a fresh project, otherwise the dashboard shows "Some data
failed to load". Copy the two `create table` statements from
[`../architecture/database.md`](../architecture/database.md) §2. Nothing writes to them any more.

## 2. Get payment-service and its credentials

1. Run payment-service locally or use a test deployment, with its Xendit account in **Test Mode**
   (setup is in the payment-service repo, not here).
2. Register Talenco as an app there with `npm run app:create`, using this app's
   `/api/payments/webhook` URL as the webhook URL. The command prints the app key and webhook secret.
3. Put them in `.env`:

```env
PAYMENT_SERVICE_URL=http://127.0.0.1:4000
PAYMENT_APP_KEY=<printed by app:create>
PAYMENT_WEBHOOK_SECRET=<printed by app:create>
```

(plus everything else `lib/env.ts` requires — Supabase, Resend, Turnstile, Upstash, `ADMIN_PASSWORD`,
`NEXT_PUBLIC_APP_URL`; see `.env.example`). Restart `npm run dev` after editing `.env`.

## 3. Start the app and make the webhook reachable

```bash
npm run dev
```

payment-service must be able to POST to `/api/payments/webhook`. If it runs on the same machine, the
`http://127.0.0.1:3000/api/payments/webhook` URL works. If it runs elsewhere, expose the app:

```bash
ngrok http 3000
```

then set `DEV_ALLOWED_ORIGIN=<your-ngrok-domain>` (no protocol; `next.config.ts` reads it into
`allowedDevOrigins`), register that domain's webhook URL for the app in payment-service, and add the
domain to the Cloudflare Turnstile allowed origins.

## 4. Walk the register wizard

Go to `/ja/register` (use the ngrok URL if you set one up). Fill all 4 steps, choose "支払いを進め、
スポットを確保したいです。" (proceed with payment) as the next step, and submit.

Check the registration email: its "お支払いへ進む / Proceed to Payment" button should link to
`/ja/my?token=...` (note `/ja/`, confirming `locale` reached the email). Open it and confirm the
payment step is shown (program choice, "Pay in full", the IDR notice).

## 5. Reach the card form

Pick a scheme, click "Enter Card Details". Confirm the embedded card form renders (iframe fields for
card number / expiry / CVV). Check the dev server log for `Checkout created`, and in Supabase that the
row now has `scheme`, `payment_type = 'full'`, `display_amount` and `payment_order_id`.

If the form does not render: check the browser console and the dev server logs first. A `502` from
`/api/payment/checkout` means payment-service rejected or did not answer (`PAYMENT_SERVICE_URL`,
`PAYMENT_APP_KEY`). An empty CARDS channel list means the Xendit account behind payment-service has
no card channel enabled.

## 6. Pay with a test card

[Xendit's documented test numbers](https://docs.xendit.co/docs/cards-simulate-card-scenarios):

| Scenario           | Card number        | Expiry          | CVV          |
| ------------------ | ------------------ | --------------- | ------------ |
| Successful payment | `4000000000001000` | any future date | any 3 digits |
| Declined payment   | `5200000000002151` | any future date | any 3 digits |
| 3DS challenge      | `4000000000002503` | any future date | any 3 digits |

Run the **successful** card first. Confirm:

- The "Pay" button enables once the form reports `submission-ready`.
- Clicking it shows a processing state, then "Confirming payment..." while
  `GET /api/payment/order` is polled.
- The panel flips to "Payment Complete" with the LINE group invite.

## 7. Confirm the webhook landed

Check the dev server log for `Payment event processed`, then in Supabase `registrations`:
`status = 'paid'`, `paid_at` set, `payment_status` is `paid` (or `active`), `payment_version` > 0.
`processed_payment_events` has one new `evt_...` row.

If the UI shows paid but the row is still `pending`, the webhook did not arrive: check that the
webhook URL registered in payment-service is this app's `/api/payments/webhook`, that
`PAYMENT_WEBHOOK_SECRET` matches, and (with ngrok) the request inspector at `http://127.0.0.1:4040`.
A `401` means signature or clock mismatch (the timestamp must be within 5 minutes).

## 8. Check the emails and `/my`

- Resend dashboard → Logs (or the inbox): subject "お支払いを確認しました / Payment Received", sent
  once even if the event is redelivered.
- Reload `/ja/my?token=...`: "お支払い完了 / Fully Paid" badge, program, amount paid, payment date,
  the thank-you note and the LINE group invite.

## 9. Re-run the failure-mode cards

Use the declined and 3DS cards from step 6 on a fresh registration. Confirm the UI shows a usable
error instead of hanging and that a declined attempt does **not** flip the registration to `paid`.

## 10. Exercise the guardrails

All of these should fail cleanly, not 500:

- `POST /api/payment/checkout` for a registration that is already `paid` → `409`.
- `POST /api/payment/checkout` with a made-up `accessToken` (valid UUID) → `404`; with a non-UUID → `400`.
- More than 3 checkout calls in an hour from the same IP → `429` (rate limiting is off in
  `NODE_ENV=development`).
- Click "Enter Card Details", then — before paying — call checkout again for the same token: the same
  order is reused (`AWAITING_PAYMENT`). After the order expires, a new one is created with
  `app_order_id` `<registration id>:2`.
- `POST /api/payments/webhook` with a missing or wrong `x-signature` → `401`, and no row changes.
- `GET /api/payment/order` without `?token=` → `400`; with an unknown token → `404`.
- `/ja/my` with no `?token=` and with a made-up token → both show the "not found" card.
- More than 30 `/my` loads in an hour from one IP → the rate-limit message.

The signature check, version guard and one-email-per-event behaviour are also covered by
`npm test` (`lib/payment-service.test.ts`, `app/api/payments/webhook/route.test.ts`).

## 11. Regression-check the register form

Confirm the "info" path (`nextStep: "info"`) still goes straight to the thank-you screen, that the
registrant appears in the `/admin` inquiries tab, and that `/ja/my?token=...` shows the registration
details without a payment form.

## 12. Before committing

```bash
npm run typecheck
npm run lint
npm test
npm run format:check
```
