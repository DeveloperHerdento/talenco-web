# Payment (Xendit) — handoff notes

> **Update 2026-11-22:** new payments go through payment-service (`lib/payment-service.ts`,
> `app/api/payment/checkout`, `app/api/payment/order`, `app/api/payments/webhook`). The routes
> `/api/payment/session`, `/api/payment/installment-session`, `/api/payment/status` and
> `/api/payment/installment-run-schedule` and the `INSTALLMENT_CRON_SECRET` variable were removed.
> Sections below that mention them describe the old direct-Xendit flow and are kept for history.
>
> **Update 2026-12-14:** the rest of the direct-Xendit path is gone too: `/api/payment/webhook`,
> `installment-charge-now`, `installment-status`, `lib/installments.ts`, `lib/xendit-payments.ts`,
> `InstallmentPaymentPanel` and the `XENDIT_SECRET_KEY` / `PEEKA_FORWARD_SECRET` variables.
> Everything below is history. Current flow: README "Payment Flow" and `docs/architecture/domain-logic.md`.

Status as of this session: **code written, nothing deployed**. No live Xendit account has been
used, no DB migration has been run against Supabase, and no real card has been charged. Read this
before touching anything under `app/api/payment/`, `components/payment/PaymentStep.tsx`, or
`lib/xendit.ts`.

## What this is (and isn't)

`README.md` documents a larger, different system — **Xendit Invoice API v2**, a `/checkout` page
with package + installment selection, an `orders` + `installment_schedules` schema, chained
invoice creation, and a daily cron retry. **None of that exists in code.** It's a future-facing
spec, not what's implemented today.

What's actually implemented is a **minimal, embedded card-payment step** added directly to the
existing 4-step register wizard:

- After a successful registration where the applicant chose `nextStep: "payment"`, the wizard
  shows a payment step instead of the thank-you screen.
- The applicant picks a **program scheme** (Online / On-Site) and a **payment type** — pay in
  full, or a fixed 4x installment plan. There is no down-payment/partial-payment option — it was
  removed; every registration is either paid in full up front or on the installment schedule.
- Full payment: card details are collected **inline**, in an embedded iframe form via Xendit's
  `xendit-components-web` SDK (Sessions API, `mode: "COMPONENTS"`) — no redirect to a
  Xendit-hosted page.
- A webhook (`/api/payment/webhook`) is the sole authority for marking a registration `paid`.
- A third payment option, **fixed 4x installments** with auto-charged saved cards, lives on a
  separate Xendit surface (the Payments API, not Sessions) — see "Installment plan" below.
- A public, tokenized status page at `/[lang]/my?token=<accessToken>` shows the registration's
  status and, while unpaid, the payment step itself.

If a future dev wants the full README-documented system (packages, installments, cron), that's a
separate, much larger effort — this is not a stepping stone toward it, it's a standalone MVP.

## Files

| File                                                | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/constants/payment.ts`                          | `PROGRAM_FEES` (scheme → IDR charge amount + JPY display amount), `resolveAmount`/`resolveDisplayAmount` (IDR/JPY, for the pre-charge selection preview only — **never** for an already-created session, see below)                                                                                                                                                                                                                                                                                                                                           |
| `lib/xendit.ts`                                     | `createCardPaymentSession()` — POST `https://api.xendit.co/sessions`, Basic Auth with `XENDIT_SECRET_KEY`, `allowed_payment_channels: ["CARDS"]`, `components_configuration.origins` restricts which origin can use the returned key                                                                                                                                                                                                                                                                                                                          |
| `lib/ratelimit.ts`                                  | `checkoutLimiter` — 3 requests/hour/IP, added alongside the existing register limiters                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `app/api/payment/session/route.ts`                  | POST — identifies the registration by `accessToken` alone (unique-indexed UUID, no separate id needed), computes the full amount **server-side**, **atomically claims** the "no active session" slot with a single conditional UPDATE before ever calling Xendit (409 if already claimed), creates the Xendit session, stores `xendit_session_id` + `xendit_session_expires_at` + `expected_amount`/`expected_currency` (IDR, charged) + `display_amount` (JPY, locked in for `/my` — see "Display amounts" below); success/cancel URLs point at `/my?token=` |
| `app/api/payment/webhook/route.ts`                  | POST — verifies `x-callback-token`, zod-validates the payload, looks up the row by `xendit_session_id`, treating a query **error** as distinct from a genuine "no match" (500 vs 200) so a transient DB hiccup can't get silently swallowed as "not found," then a **single atomic conditional update** (not-yet-paid + amount/currency match) both cross-checks and idempotently marks it paid, sends the confirmation email — with `htmlEscape()` on the registrant's name and via `after()` so Vercel can't freeze the function before the send completes  |
| `app/api/payment/status/route.ts`                   | GET — tiny read-only status lookup by `accessToken`, rate-limited (`statusLimiter`). Polled client-side to confirm the webhook actually landed before the UI declares success                                                                                                                                                                                                                                                                                                                                                                                 |
| `components/payment/useXenditCardSession.ts`        | Shared client hook — owns the phase/ready/error state, mounts the Xendit Components card form, drives `submit()`. Accepts an optional `confirmPaid()` that's awaited (via a `"confirming"` phase) before calling `onPaid()`, instead of trusting the browser's `session-complete` event alone. If no CARDS-only channel is active on the business account, falls back to `createChannelPickerComponent()` (full channel picker) rather than showing a hard error                                                                                              |
| `components/payment/pollPaymentStatus.ts`           | Polls `/api/payment/status` a bounded number of times until a caller-supplied predicate matches or the attempt budget runs out                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `components/payment/SecurityDisclaimer.tsx`         | Shared lock-icon disclaimer, extracted so both payment surfaces show identical wording                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `components/payment/PaymentStep.tsx`                | Client UI — scheme + payment-type (full/installment) pickers, security disclaimer, uses the shared hook against `/api/payment/session` for full payment, confirms via `status === 'paid'`. Self-contained (`accessToken`/`locale`/`onPaid` props only) — used via `InitialPaymentPanel`, not the register wizard directly                                                                                                                                                                                                                                     |
| `components/payment/InitialPaymentPanel.tsx`        | Client wrapper around `PaymentStep` for `/my` — shows a "payment complete" state after `onPaid` fires, so payment is a link from the confirmation email rather than a step inside the register wizard                                                                                                                                                                                                                                                                                                                                                         |
| `components/register/RegisterForm.tsx`              | Always shows `ThankYou` after submit, regardless of `nextStep` — payment (when `nextStep === "payment"`) happens later via the `/my?token=` link in the confirmation email, not inline in the wizard                                                                                                                                                                                                                                                                                                                                                          |
| `app/[lang]/my/page.tsx`                            | Server component — looks up the registration by `?token=` (via `statusLimiter`, 30/hr/IP, reusing `getClientIpFromHeaders` from `lib/request.ts` instead of a duplicate parser), shows status + amount (from the stored, locked-in `display_amount` — never recomputed from live `PROGRAM_FEES`), renders `InitialPaymentPanel` when unpaid with `next_step === 'payment'`, and `InstallmentPaymentPanel` when `payment_type === 'installment' && status === 'paid'`                                                                                          |
| `lib/xendit-payments.ts`                            | Separate client for Xendit's **Payments API** (`v3/payment_requests`, `v3/customers`) — `ensureXenditCustomer()`, `createSavedCardPayment()` (installment 1, `type: "PAY_AND_SAVE"`), `chargeInstallmentToken()` (installments 2-4, `card_on_file_type: "RECURRING"`). Field shapes follow Xendit's documented general pattern, not verified against a live call — see the file's top comment                                                                                                                                                                 |
| `lib/installments.ts`                               | `claimAndChargeInstallments()` — shared atomic-claim-then-charge logic used by both the pay-early route and the daily scheduled route, so the claim invariant (flip `scheduled → charging` before calling Xendit) lives in one place                                                                                                                                                                                                                                                                                                                          |
| `app/api/payment/installment-session/route.ts`      | POST — installment 1. Same accessToken/atomic-claim shape as `session/route.ts`, but the "claim" is the unique index on `installment_plans.registration_id` (a plain INSERT, no UPDATE sentinel needed). Inserts the plan + all 4 `installments` rows from `resolveInstallmentSchedule()`, creates the Xendit customer, then the `PAY_AND_SAVE` payment                                                                                                                                                                                                       |
| `app/api/payment/installment-charge-now/route.ts`   | POST `{ accessToken, mode: "next" \| "all" }` — the two pay-early actions. Amount is always summed server-side from `status = 'scheduled'` rows, never client-supplied                                                                                                                                                                                                                                                                                                                                                                                        |
| `app/api/payment/installment-run-schedule/route.ts` | GET, `Authorization: Bearer <INSTALLMENT_CRON_SECRET>` — meant to be hit once daily by an external scheduler. Charges every plan with a due, unpaid installment                                                                                                                                                                                                                                                                                                                                                                                               |
| `app/api/payment/installment-status/route.ts`       | GET — read-only installment progress by `accessToken`, polled client-side after a charge is submitted (same pattern as `status/route.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `components/payment/InstallmentPaymentPanel.tsx`    | Client UI for `/my` — 4-row progress list, saved-card-last4 display, the two pay-early buttons                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `components/payment/PaymentSuccessBadge.tsx`        | Shared success-state badge (lucide `Check` in the `bg-brand-orange` circle) — used by `RegisterForm.tsx`'s `ThankYou`, `InitialPaymentPanel`, and `InstallmentPaymentPanel`, so all success screens are visually identical by construction                                                                                                                                                                                                                                                                                                                    |

## Installment plan (fixed 4x)

A second payment option alongside full payment, added to `PaymentStep.tsx`. **No plan choice** — every
applicant who picks it gets exactly 4 installments, on a schedule derived from
`INSTALLMENT_PAYMENT_DEADLINE` (`lib/constants/payment.ts`), not a fixed monthly cadence — see
`resolveInstallmentSchedule()`. If fewer than `INSTALLMENT_MIN_DAYS_REMAINING` days are left before
the deadline, the option doesn't render at all.

**This is not Xendit-managed recurring billing.** There's no subscription object on Xendit's side
that fires on its own. Every installment — the daily scheduler's auto-charge, or a user clicking
"pay next"/"pay all remaining" — is a separate `POST /v3/payment_requests` call this app makes,
reusing a saved `payment_token_id` instead of asking for the card again. This app owns the
schedule and the trigger entirely.

**Flow:**

1. Installment 1 (`installment-session/route.ts`) is user-present — `type: "PAY_AND_SAVE"`, a 3DS
   redirect (`actions[0].url`), and on success a `payment_token.activation` webhook event stores
   the reusable `payment_token_id` + `card_last4` on `installment_plans`. This is also what flips
   `registrations.status` to `paid` for this payment path (the full-payment leg's equivalent signal).
2. Installments 2-4 fire either from the daily `installment-run-schedule` route or from the user
   clicking "pay next"/"pay all remaining" on `/my` — both go through the same
   `claimAndChargeInstallments()` helper, which atomically flips the targeted rows
   `scheduled → charging` before calling Xendit, so a doubled trigger can't double-charge.
3. The outcome always arrives via a `payment.capture` webhook (a different event family than
   `payment_session.completed`), matched back to its `installments` rows by summing the
   currently-`charging` rows per plan until one group's total equals the capture's amount —
   `xendit_payment_request_id` isn't known until this response arrives, so it can't be the lookup
   key going in.
4. **"Pay all remaining"** sums every still-`scheduled` row and charges once; every covered row
   gets marked `paid` together, sharing one `xendit_payment_request_id`. There is deliberately no
   arbitrary-partial-amount option — only "next" or "all" — so which installments a payment covers
   is never ambiguous.
5. A failed charge (any trigger) flips the affected row(s) to `manual_pending` and emails a
   fallback — this part still needs to be wired to an actual Sessions-API pay-link (same
   atomic-claim + session-creation pattern as `session/route.ts`); today it only sends the email,
   see "Known gaps" below.

**Unresolved, flagged rather than guessed at:**

- The exact CARDS-channel request/response shape for `PAY_AND_SAVE` (specifically the 3DS
  `actions` field) was not verified against a live Xendit call — confirm in test mode before
  relying on this in production.
- Card-network compliance (Visa/Mastercard stored-credential rules typically require advance
  notice before each charge and a clear cancellation path) — Xendit's docs only say "clearly
  communicate charges to the customer." Needs legal/business sign-off on the email copy before
  launch.
- Whether Xendit's dashboard needs a second registered webhook URL for Payments API events, or
  routes them to the same URL as the Sessions API webhook.
- `INSTALLMENT_CRON_SECRET`-protected `installment-run-schedule` needs an actual daily trigger
  wired up at the infra level (a Netlify Scheduled Function, or any external cron hitting the URL)
  — nothing calls it on its own yet.

## Before this can run at all

1. **Pricing is resolved.** `lib/constants/payment.ts` charges in `IDR` (Xendit Sessions settle in
   `IDR`, `PHP`, `VND`, `THB`, `SGD`, `MYR`, or `USD`), computed from the approved JPY sticker
   price at the business-provided rate (¥1 = Rp112.99) — ¥29,800 → Rp3,367,102 online,
   ¥298,000 → Rp33,671,020 on-site. The site still displays JPY (see
   `components/course/CourseSchemes.tsx`); `PROGRAM_FEES` in `lib/constants/payment.ts` carries
   both figures so nothing needs re-deriving. If the approved rate or sticker price ever changes,
   update `PROGRAM_FEES` there — it's the single source of truth for both currencies.
2. **Run the DB migration.** If the `registrations` table doesn't exist yet in your Supabase
   project (fresh project → `alter table registrations` fails with
   `42P01: relation "registrations" does not exist"`), you need the **base table from
   `README.md` first**, then the Xendit columns and now `locale`. See
   `testing-payment.md` step 1 for the full, combined SQL to paste into the Supabase SQL editor
   in one go. Skip `README.md`'s `orders` and `installment_schedules` tables — nothing in this
   codebase queries them.

   You do **not** need to configure Row Level Security (RLS) for any of this to work — see
   "RLS" below.

3. **Set env vars** (extends `lib/env.ts`'s required list):

   ```env
   XENDIT_SECRET_KEY=xnd_development_...
   XENDIT_WEBHOOK_TOKEN=any_random_string   # same value set in the Xendit dashboard
   ```

4. **Xendit dashboard**: create/confirm the business, get a secret key, register the Payment
   Session webhook URL (`https://yourdomain.com/api/payment/webhook`) with the same callback
   token as `XENDIT_WEBHOOK_TOKEN`, and confirm the `CARDS` channel is enabled.
5. **Test in Xendit test mode** end-to-end — session create → card entry (Xendit provides test
   card numbers) → webhook fires → `registrations.status` flips to `paid`. Use ngrok to expose
   localhost for the webhook, same as the existing Turnstile/Resend setup instructions in
   `README.md`.

## RLS

Row Level Security (RLS) is a Postgres feature — policies attached to a table that filter which
rows a given request can see or modify, enforced by the database itself. Supabase has two API
keys: the **anon key** (safe for the browser, subject to RLS) and the **service-role key**
(server-only, **bypasses RLS entirely**).

`lib/supabase.ts` uses the service-role key, server-side only, everywhere in this codebase —
register, payment session, payment webhook. So RLS policies are irrelevant to whether any of this
works; the service-role client always has full table access regardless of what RLS says. You can
turn RLS on for `registrations` (Supabase's dashboard will nag you to) purely as defense-in-depth
against the anon key ever being used against this table by mistake — it changes nothing about the
app's actual behavior.

## Security decisions already made

- **Amount is never client-supplied.** The client sends `(scheme, paymentType)`; the server looks
  up the price. If you ever add a "custom amount" field, this invariant is what you'd be breaking
  — don't.
- **Card data never touches this server.** The card form is Xendit's iframe, mounted via
  `createChannelComponent`; the browser SDK talks to Xendit directly. `/api/payment/session` only
  ever receives a `components_sdk_key`.
- **The webhook is the source of truth**, not the browser's `session-complete` event — that event
  only drives the UI (shows the thank-you screen). A user closing the tab mid-payment doesn't
  prevent the registration from eventually being marked paid once Xendit calls the webhook.
- **Webhook auth** is a timing-safe comparison of `x-callback-token` against
  `XENDIT_WEBHOOK_TOKEN` — same pattern the README already specifies for the (unbuilt) Invoice
  webhook.
- **Webhook amount cross-check is baked into the mutation itself**, not a separate read-then-write
  step: the update's `WHERE` clause requires `xendit_session_id` match, `status != 'paid'`, and
  `expected_amount`/`expected_currency` to match what `/api/payment/session` stored. If Xendit's
  retries (up to 6x) land close together, only one can ever win the row — no TOCTOU race. Zero
  rows updated → a secondary read-only query figures out why (not found / already paid / amount
  mismatch) purely to pick the right HTTP response, never to gate the mutation.
- **Identity is `accessToken` alone** — a server-generated, unique-indexed UUID, the only handle
  the browser ever holds for its registration (same shape as the register email's `/my?token=`
  link). A wrong token looks identical to "not found," so there's nothing to enumerate.
- **`components_sdk_key` is origin-locked** via `components_configuration.origins` at session
  creation — a leaked key can't be used to mount the card form on another domain.
- **`/my` is rate-limited** (`statusLimiter`, 30/hr/IP) and sets `referrer: "no-referrer"` in its
  metadata — the access token lives in the URL's query string, so an outbound link clicked from
  this page (LINE, WhatsApp, etc.) must not leak it via the `Referer` header.
- **A second concurrent session can't silently orphan the first — enforced atomically, not by a
  prior read.** A first version of this guard just read `xendit_session_id`/`expires_at` and
  rejected if still active, but that's a check-then-act race: two concurrent requests can both
  pass the read before either writes. It's now a single conditional `UPDATE ... WHERE id = ...
AND status != 'paid' AND (xendit_session_id IS NULL OR xendit_session_expires_at < now())` that
  writes a `"__claiming__"` sentinel — Postgres only lets one concurrent UPDATE's WHERE clause
  match, so only one request can ever win the claim; the loser gets 409 with zero Xendit calls
  made. If the Xendit call then fails after claiming, the sentinel's own 5-minute expiry lets a
  later retry reclaim the slot — no stuck row, no manual cleanup.
- **The webhook looks up rows with two parallel `.eq()` queries, not a string-built `.or()`.**
  `.or()` takes a raw PostgREST filter expression; interpolating `payment_session_id` into one
  directly means a value containing a comma or parenthesis could alter which row the filter
  actually matches. Two plain `.eq()` calls have no such parsing surface. A query **error** on
  either side is treated as a failure (500, so Xendit retries) rather than folded into "no match"
  (200, never retried) — a transient DB error must not look identical to "this session belongs to
  nothing," or a real payment can be dropped with no way to recover it.
- **The UI confirms against the server before declaring success.** Xendit's `session-complete`
  event only means the browser's card charge was authorized — it says nothing about whether our
  webhook has actually landed and updated the DB. `PaymentStep` now polls
  `/api/payment/status` for a few seconds after `session-complete` before flipping to a success
  state; if the webhook is slow or gets rejected (e.g. the amount-mismatch case above), the UI
  says so instead of showing a false "paid" state that the DB doesn't back up.
- **Confirmation emails are sent via `after()`** (`next/server`), not a bare un-awaited promise —
  a fire-and-forget `.catch()` can be silently dropped if the serverless function is frozen right
  after the response returns, which `after()` is specifically designed to prevent. The registrant's
  name is also run through `htmlEscape()` before being interpolated into the email HTML — it
  wasn't in the webhook's two emails even though the sibling registration email in
  `app/api/register/route.ts` already did this, which would have let HTML/script markup in a
  submitted name render in the recipient's mail client.
- **Payment session redirect URLs point at `/my?token=`, not the register wizard.** If a card
  triggers a full-page 3DS redirect, landing back on `/register` would show a blank form with no
  memory of the payment that just happened; `/my` re-derives the true status from the DB via the
  token regardless of how the user got there.

## Testing this end to end

See **`testing-payment.md`** — a 14-step checklist covering the DB migration, Xendit test-mode
setup, ngrok, the documented Xendit test card numbers, and the guardrails to exercise (409 on
already-paid, 404 on a bad token, 429 on rate limit, 401 on a bad webhook token).

## Known gaps / explicitly out of scope

- No retry/recovery if the webhook never arrives (no cron, no reconciliation job). A registration
  that was actually charged but whose webhook got lost would show as still `pending` — check the
  Xendit dashboard directly if that's ever suspected.
- No refund flow.
