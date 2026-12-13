# Testing the Xendit payment flow — step by step

> **Update 2026-11-22:** new payments go through payment-service (`lib/payment-service.ts`,
> `app/api/payment/checkout`, `app/api/payment/order`, `app/api/payments/webhook`). The routes
> `/api/payment/session`, `/api/payment/installment-session`, `/api/payment/status` and
> `/api/payment/installment-run-schedule` and the `INSTALLMENT_CRON_SECRET` variable were removed.
> Sections below that mention them describe the old direct-Xendit flow and are kept for history.

Background and architecture live in `payment.md`. This is just the checklist to actually run it.
Do these in order — each step depends on the one before it.

## 1. Run the DB migration

Against your Supabase project, in the SQL editor (**Dashboard → SQL Editor → New query**).

If this is a **fresh Supabase project** — `registrations` doesn't exist yet — run the base table
from `README.md` first, then the Xendit columns, in one script:

```sql
-- Enable UUID generation
create extension if not exists "pgcrypto";

-- Registrations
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

-- Xendit payment columns (full payment)
alter table registrations
  add column scheme                    text,
  add column payment_type              text,          -- 'full' | 'installment'
  add column xendit_session_id         text,
  add column xendit_session_expires_at timestamptz,
  add column xendit_payment_id         text,
  add column expected_amount           int,
  add column expected_currency         text,
  add column display_amount            int,           -- JPY equivalent, locked in with expected_amount
  add column paid_at                   timestamptz;

create index registrations_xendit_session_idx on registrations (xendit_session_id);

-- Only needed if your table predates the /my status page (locale wasn't captured before)
alter table registrations
  add column if not exists locale text not null default 'ja';
```

If `registrations` **already exists** (you've been testing `/api/register` already), just run the
`alter table` blocks on their own — running `create table registrations` again will error since
the table's already there. The `locale` column uses `add column if not exists`, so it's always
safe to re-run on its own.

> There used to be a second `down payment + balance` payment path here (`balance_amount`,
> `balance_session_id`, etc., plus `/api/payment/balance-session` and `BalancePaymentPanel.tsx`).
> It's been removed — every registration is now either paid in full, or on the 4x installment
> plan (step 1b). If your Supabase project still has those `balance_*` columns from an earlier
> setup, they're harmless to leave (nothing writes to them anymore) or drop if you'd rather clean
> up: `alter table registrations drop column if exists balance_amount, drop column if exists
balance_currency, drop column if exists display_balance_amount, drop column if exists
balance_session_id, drop column if exists balance_session_expires_at, drop column if exists
balance_payment_id, drop column if exists balance_paid_at;`

There's an old, never-built `orders` + `installment_schedules` schema mentioned in this repo's
history — unrelated to the real `installment_plans`/`installments` tables in step 1b below, and
still not queried by anything.

Without this, `/api/payment/session` fails on the `.update(...)` call (columns don't exist) — the
session still gets created at Xendit, but the app never records it.

You do not need to set up Row Level Security for any of this — see `payment.md` → "RLS."

## 1b. Installment plan tables

Only needed if you're testing the fixed 4x installment payment path (`/api/payment/installment-*`).
Run once, alongside step 1's migration:

```sql
create table installment_plans (
  id                uuid primary key default gen_random_uuid(),
  registration_id   uuid not null references registrations(id) on delete cascade,
  currency          text not null,
  xendit_customer_id text,             -- Xendit's customer record, created alongside the plan
  payment_token_id  text,               -- set once installment 1's saved-card token is activated
  card_last4        text,                -- display only — never the token itself, never full PAN
  status            text not null default 'pending',  -- pending | active | completed | failed
  created_at        timestamptz not null default now()
);

create table installments (
  id                     uuid primary key default gen_random_uuid(),
  plan_id                uuid not null references installment_plans(id) on delete cascade,
  installment_no         int not null,           -- 1..4, fixed
  amount                 int not null,
  due_date               date not null,           -- deadline-derived, see lib/constants/payment.ts
  status                 text not null default 'scheduled',
  -- scheduled | charging | paid | failed | manual_pending
  attempt_count          int not null default 0,
  xendit_payment_request_id text,                 -- shared across rows paid together via "pay all"
  paid_at                timestamptz,
  manual_session_id      text,                     -- Sessions-API fallback link (not yet wired, see payment.md)
  manual_session_expires_at timestamptz,
  created_at             timestamptz not null default now()
);

create index installments_plan_idx on installments (plan_id);
create index installments_due_idx  on installments (status, due_date);
create unique index installment_plans_registration_idx on installment_plans (registration_id);
```

No migration needed on `registrations` itself — `payment_type` already exists (`'dp' | 'full'`)
with no `check` constraint, so the app can just start writing `'installment'` into it as a third
value.

## 2. Get Xendit test-mode keys

Sign up / log in at [xendit.co](https://xendit.co), stay in **Test Mode** (toggle top-left of the
dashboard) → Dashboard → Settings → API Keys → copy the **Secret Key** (starts
`xnd_development_...`). Test mode never touches real money.

## 3. Start the app and expose it

```bash
npm run dev
ngrok http 3000
```

Set `DEV_ALLOWED_ORIGIN=<your-ngrok-domain>` (no protocol) in `.env.local` — `next.config.ts`
reads it into `allowedDevOrigins` — and add the same domain to the Cloudflare Turnstile allowed
origins (same as the existing register-form setup instructions in `README.md`).

## 4. Register the webhook

Xendit dashboard (test mode) → Settings → Webhooks → add:

```
https://<your-ngrok-domain>/api/payment/webhook
```

Set a **Callback Verification Token** (any random string) — reuse it as `XENDIT_WEBHOOK_TOKEN`
below. If you're also testing the installment plan, confirm in the Xendit dashboard whether
Payments API events (`payment_token.activation`, `payment.capture`) route to this same webhook URL
or need a second one registered — unconfirmed as of this writing (see `payment.md` → "Installment
plan").

## 5. Set env vars

In `.env.local`:

```env
XENDIT_SECRET_KEY=xnd_development_...
XENDIT_WEBHOOK_TOKEN=<the same random string from step 4>
INSTALLMENT_CRON_SECRET=<any random string>   # protects GET /api/payment/installment-run-schedule
```

(plus everything already required by `lib/env.ts` — Supabase, Resend, Turnstile, Upstash.) To
exercise the daily auto-charge locally instead of waiting for a real cron, call the route directly:

```bash
curl -H "Authorization: Bearer <INSTALLMENT_CRON_SECRET>" https://<your-ngrok-domain>/api/payment/installment-run-schedule
```

Restart `npm run dev` after adding these.

## 6. Walk the register wizard

Go to `http://<ngrok-domain>/ja/register` — **use the ngrok URL, not `localhost`**, since the
webhook needs a public address to reach you. Fill all 4 steps, choose "支払いを進め、スポットを
確保したいです / proceed with payment" as the next step, and submit.

Check the registration confirmation email that arrives: its "登録状況を確認する / View My
Registration" button should link to `/ja/my?token=...` (note the `/ja/` — confirms the `locale`
field made it through to the email). Open that link now and confirm it shows "お支払い待ち /
Payment Pending" — you haven't paid anything yet.

## 7. Reach the payment step

Pick a scheme, leave "Pay in full" selected, click "Enter Card Details." Confirm the embedded card form actually
renders (iframe fields for card number / expiry / CVV).

If it doesn't render: check the browser console and the dev server logs first.
`getActiveChannels({filter: "CARDS"})` returning empty means the Xendit business account doesn't
have a card channel enabled yet — check the dashboard.

## 8. Pay with a test card

[Xendit's documented test numbers](https://docs.xendit.co/docs/cards-simulate-card-scenarios):

| Scenario           | Card number        | Expiry          | CVV          |
| ------------------ | ------------------ | --------------- | ------------ |
| Successful payment | `4000000000001000` | any future date | any 3 digits |
| Declined payment   | `5200000000002151` | any future date | any 3 digits |
| 3DS challenge      | `4000000000002503` | any future date | any 3 digits |

Run the **successful** card first. Confirm:

- The "Pay" button enables once the form reports `submission-ready`.
- Clicking it shows a processing state.
- Once Xendit confirms, the wizard flips to the thank-you screen (`session-complete` fired).

## 9. Confirm the webhook actually landed

Check the dev server terminal for the `"Registration marked paid"` log line, then check the
Supabase table editor: `registrations.status` should be `paid`, `paid_at` set,
`xendit_payment_id` populated.

If the UI shows "paid" but the DB row is still `pending`, the webhook didn't reach you — check
ngrok's request inspector (`http://127.0.0.1:4040`) for a failed delivery, and confirm the webhook
URL and callback token in the Xendit dashboard match `.env.local` exactly.

## 10. Check the confirmation email

Resend dashboard → Logs, or the actual inbox if using a real address — subject "お支払いを確認
しました / Payment Received."

## 11. Re-run the failure-mode cards

Use the declined and 3DS cards from step 8. Confirm the UI surfaces a usable error instead of
hanging, and that a declined attempt does **not** flip the registration to `paid`.

## 12. Exercise the guardrails

All of these should fail cleanly, not 500:

- Re-submit the same registration after it's already `paid` → `/api/payment/session` returns 409.
- Call `/api/payment/session` with a made-up/wrong `accessToken` (no `registrationId` field
  exists anymore — `accessToken` alone is the identity) → 404.
- Hit `/api/payment/session` more than 3 times in an hour from the same IP → 429.
- POST to `/api/payment/webhook` with a wrong or missing `x-callback-token` → 401.
- POST to `/api/payment/webhook` with a `payment_session.completed` event whose `amount`/
  `currency` don't match `expected_amount`/`expected_currency` on the row → 409, and
  `registrations.status` stays `pending` (confirms the atomic update's WHERE clause is doing its
  job, not just the earlier read-only check).
- **Double-submit guard**: on the payment step, click "Enter Card Details," then — before paying
  or letting the session expire — reopen the same `/register` flow in a second tab (or just call
  `/api/payment/session` again with the same `accessToken`/`scheme`) → expect `409`
  ("a payment is already in progress"), not a silently overwritten `xendit_session_id`. Wait past
  the session's `expires_at` (~30 min) and confirm a new session can then be created.
- **Confirming phase**: after paying with the successful test card, the Pay button should
  briefly read "お支払いを確認しています... / Confirming payment..." (polling
  `/api/payment/status`) before the UI shows success — it should not flip to success the instant
  `session-complete` fires, ahead of the webhook.

## 13. Exercise the remaining `/my` guardrails

- **POST a webhook payload with a `payment_session_id` that matches no row's `xendit_session_id`**
  → expect `200`, a logged warning, no DB write, no 500.
- **Visit `/ja/my` with no `?token=`, and with a made-up token** → both show the "not found" /
  "missing" card, not an error page.
- **Hit `/[lang]/my?token=...` more than 30 times in an hour from the same IP** → the page
  should show the rate-limit message instead of the registration (confirms `statusLimiter` is
  wired into the page, not just the API routes).

> There used to be a down-payment + balance flow tested here (`/api/payment/balance-session`,
> `BalancePaymentPanel`). It's been removed — every registration is now full payment or the 4x
> installment plan (step 15).

## 14. Regression-check the rest of the register form

The payment step is new, but `RegisterForm.tsx` was edited to add it — confirm the "info" path
(`nextStep: "info"`) still goes straight to the thank-you screen, unchanged.

## 15. Test the installment plan (fixed 4x)

Needs `INSTALLMENT_PAYMENT_DEADLINE` (`lib/constants/payment.ts`) to still be far enough in the
future — if you're testing after that date's passed, bump it locally first, or the option won't
render at all (see step 15.1).

**15.1 — Option visibility.** On a fresh registration's payment step, confirm "4回の分割払い / Pay
in 4 installments" appears as a second radio option alongside "Pay in full." Temporarily set
`INSTALLMENT_PAYMENT_DEADLINE` to 2 days from now, reload, and confirm the option disappears
(`resolveInstallmentSchedule()` returning `null`) — then revert it.

**15.2 — Installment 1 (card save + first charge).** Select the installment option, click "Enter
Card Details." Unlike full payment, this **redirects the browser** to Xendit's hosted 3DS page
(`actions[0].url`) instead of rendering an inline iframe — confirm the redirect happens. Complete
it with a test card (start with the successful one from step 8's table; confirm separately whether
Xendit's PAY_AND_SAVE/recurring flow has its own dedicated test cards — not yet verified, see
`payment.md` → "Installment plan"). You should land back on `/[lang]/my?token=...`
(`successReturnUrl`).

Confirm in Supabase:

- `installment_plans`: one row, `payment_token_id` and `card_last4` populated,
  `xendit_customer_id` set, `status = 'active'`.
- `installments`: exactly 4 rows, `installment_no` 1-4, `due_date`s matching
  `resolveInstallmentSchedule()`'s output (1 = today, 4 = the deadline), installment 1
  `status = 'paid'`, 2-4 still `scheduled`.
- `registrations.status = 'paid'`, `payment_type = 'installment'` — this is what makes `/my` stop
  showing the payment picker and start showing `InstallmentPaymentPanel`.
- Dev server log: `"Installment plan created"` then (from the webhook) a `payment.capture`
  success log for installment 1.

**15.3 — `/my` progress view.** Reload `/my?token=...`. Confirm: the "分割払い中 / Installments in
Progress" badge, a 4-row list (1 marked paid, 2-4 upcoming with their due dates), the card-last4
line, and both "次回分を今すぐ支払う / Pay Next Now" and "残額を今すぐ支払う / Pay Full Remaining
Now" buttons (the latter only shows when more than 1 installment remains).

**15.4 — Pay next now.** Click "Pay Next Now." Confirm: the button shows a processing state, the
row for installment 2 briefly reads "処理中 / Processing" (`status = 'charging'`), then flips to
"支払い済み / Paid" once the panel's poll picks up the `payment.capture` webhook's result. Confirm
in Supabase: installment 2 `status = 'paid'`, `xendit_payment_request_id` set, `paid_at` set.
Confirm the `"installment 2 received"` email fires.

**15.5 — Pay all remaining.** On a **separate** test registration (fresh installment plan, paid
installment 1 the same way as 15.2), click "Pay Full Remaining Now" instead of paying one at a
time. Confirm: one charge for the sum of installments 2-4, and afterward all three rows show
`status = 'paid'` sharing the **same** `xendit_payment_request_id` — confirms the webhook's
amount-matching grouped them correctly rather than only marking one row. Confirm
`installment_plans.status` flips to `'completed'` and `/my` now shows the "分割払いが完了しました"
success state (no more progress list).

**15.6 — Declined charge → manual fallback.** Force a charge to fail (a Xendit test scenario for a
declined recurring/token charge — confirm the right test setup in Xendit's docs, since this is a
different code path from the 3DS-challenge card used for Sessions). Confirm: the row flips to
`manual_pending` (not stuck on `charging`), the "分割払いのお支払いに失敗しました" email fires, and
— this is a known gap, not a bug — nothing on `/my` yet resolves a `manual_pending` row on its own
(see `payment.md` → "Installment plan" → "Unresolved").

**15.7 — Daily scheduler.** Manually push installment 3 or 4's `due_date` into the past via the
Supabase table editor, then trigger the route directly:

```bash
curl -H "Authorization: Bearer <INSTALLMENT_CRON_SECRET>" https://<your-ngrok-domain>/api/payment/installment-run-schedule
```

Confirm the response (`{ charged, skipped }`), the row transitions the same way as 15.4, and that
calling the route **without** the `Authorization` header (or with a wrong secret) returns `401`.

**15.8 — Guardrails.**

- `POST /api/payment/installment-session` on a registration that already has a plan → `409`
  (unique-index conflict on `installment_plans.registration_id`), not a duplicate plan.
- `POST /api/payment/installment-charge-now` with `mode: "next"` when nothing is left unpaid →
  `409` ("nothing left to pay").
- `POST /api/payment/installment-charge-now` with a wrong/made-up `accessToken` → `404`.
- Click "Pay Next Now" twice quickly (double-click) → confirm only **one** charge fires, not two —
  the second request's atomic claim should find 0 rows still `scheduled` and return `409`.
- Hit `installment-charge-now` more than 3 times in an hour from the same IP → `429`.

## 16. Before committing

```bash
npx tsc --noEmit
npm run lint
```
