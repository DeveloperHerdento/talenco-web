# Payment — how it works today

Checkout is **full payment only** (one card payment per registration). Talenco never talks to
Xendit directly: this app calls **payment-service** (a separate internal service), which owns the
Xendit integration, and payment-service reports results back through a signed webhook. Read this
before touching `app/api/payment/`, `app/api/payments/`, `components/payment/` or
`lib/payment-service.ts`.

Related docs: step-by-step test guide [`testing-payment.md`](testing-payment.md), the reasons behind
the code [`architecture/domain-logic.md`](architecture/domain-logic.md), schema
[`database-migration.md`](database-migration.md).

## Actors

| Actor           | Role                                                                                    |
| --------------- | --------------------------------------------------------------------------------------- |
| Applicant       | Registers, then pays from the `/[lang]/my?token=` link in the confirmation email        |
| talenco-web     | Creates the checkout, shows the card form, mirrors order state into `registrations`     |
| payment-service | Creates the order and Xendit session, holds the Xendit key, sends signed events         |
| Xendit          | Card capture (embedded Components iframe in the browser); notifies payment-service only |
| Supabase        | `registrations` row per applicant, `processed_payment_events` for webhook dedupe        |
| Resend          | Registration email and payment-received email                                           |

## Pricing

`lib/constants/payment.ts` is the single source of truth.

| Scheme   | Charged (IDR) | Shown (JPY, tax excluded) |
| -------- | ------------- | ------------------------- |
| `online` | Rp 3,367,102  | 29,800                    |
| `onsite` | Rp 33,671,020 | 298,000                   |

The card is charged in IDR (`XENDIT_CURRENCY`); the JPY amount is for display and is stored in
`registrations.display_amount` when checkout is created. The client sends only `scheme`; the server
resolves the amount with `resolveAmount()`.

## Flow

```mermaid
sequenceDiagram
  participant B as Browser (/my)
  participant T as talenco-web
  participant P as payment-service
  participant X as Xendit
  B->>T: POST /api/payment/checkout {accessToken, scheme}
  T->>P: POST /v1/checkouts (ONE_TIME, COMPONENTS, IDR)
  P-->>T: order_id, components_sdk_key, expires_at
  T-->>B: {orderId, sdkKey, amount, currency}
  B->>X: card entered in the embedded Components form
  X-->>B: session-complete
  B->>T: GET /api/payment/order?token= (poll)
  T->>P: GET /v1/orders/{id}
  X->>P: payment result
  P->>T: POST /api/payments/webhook (signed)
  T->>T: mirror order into registrations, dedupe event, send email
```

1. **Registration.** `POST /api/register` inserts the `registrations` row (`status = pending`) and
   emails a `/[lang]/my?token=<access_token>` link.
2. **Checkout** (`app/api/payment/checkout/route.ts`). Rate limit 3/hour/IP. Looks the registration
   up by `access_token`; `409` if already `paid`. If it already has a `payment_order_id`, the existing
   order is read from payment-service: `EXPIRED`/`CANCELED` gets a new `app_order_id`
   (`<reg.id>:2`, `:3`, ...), `AWAITING_PAYMENT` reuses the current one, any other status returns
   `409` ("payment already in progress"). It then calls `createCheckout` and writes `scheme`,
   `payment_type = "full"` and `display_amount` (plus `payment_order_id` and a reset
   `payment_status`/`payment_version`/`installments_paid` for a new order). Payment-service failures
   return `502`.
3. **Card form** (`components/payment/PaymentStep.tsx`, `useXenditCardSession.ts`). The browser
   mounts `xendit-components-web` with the returned `sdkKey`. Card data goes to Xendit's iframe and
   never touches this server. On `session-complete` the client polls
   `GET /api/payment/order?token=` (8 attempts, 1.2 s apart) until the order is `COMPLETED` or
   `ACTIVE`, then shows success.
4. **Webhook** (`app/api/payments/webhook/route.ts`). The only code that writes payment state.
   Verifies `x-timestamp` and `x-signature` (HMAC-SHA256 of `<timestamp>.<raw body>` with
   `PAYMENT_WEBHOOK_SECRET`, 5-minute window); `401` otherwise. It mirrors the order snapshot into
   `registrations` only when `order.version` is newer than `payment_version`, records the event id in
   `processed_payment_events` (a duplicate returns `200` without side effects) and, for
   `payment.succeeded` on a `ONE_TIME` order, sends the payment-received email.
5. **`/my`** (`app/[lang]/my/page.tsx`). Reads the registration by token. Unpaid registrants who
   chose payment see `InitialPaymentPanel`; paid users see the registration details, a thank-you note
   and the participant LINE group invite (`LineGroupInvite`).

### Order status mirror

| payment-service order status | `registrations.payment_status` | Also sets                  |
| ---------------------------- | ------------------------------ | -------------------------- |
| `AWAITING_PAYMENT`           | `pending`                      |                            |
| `ACTIVE`                     | `active`                       | `status = paid`, `paid_at` |
| `COMPLETED`                  | `paid`                         | `status = paid`, `paid_at` |
| `PAST_DUE`                   | `past_due`                     |                            |
| `CANCELED`                   | `canceled`                     |                            |
| `EXPIRED`                    | `null`                         |                            |

`paid_at` is the earliest succeeded payment in the snapshot, else the time the event is processed.

## Files

| File                                | Purpose                                                                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/payment-service.ts`            | Client (`createCheckout`, `getOrder`) and `verifyPaymentEvent`                                                                                    |
| `lib/constants/payment.ts`          | `PROGRAM_FEES`, amount resolvers, currency formatters                                                                                             |
| `app/api/payment/checkout/route.ts` | Creates or resumes the order                                                                                                                      |
| `app/api/payment/order/route.ts`    | Status poll (read-only)                                                                                                                           |
| `app/api/payments/webhook/route.ts` | Signed events from payment-service                                                                                                                |
| `lib/emails/payment.ts`             | Payment-received email (with LINE group invite)                                                                                                   |
| `components/payment/`               | `PaymentStep`, `InitialPaymentPanel`, `useXenditCardSession`, `pollPaymentStatus`, `LineGroupInvite`, `PaymentSuccessBadge`, `SecurityDisclaimer` |

## Configuration

Three variables connect this app to payment-service: `PAYMENT_SERVICE_URL`, `PAYMENT_APP_KEY`,
`PAYMENT_WEBHOOK_SECRET`. The key and secret are printed by `npm run app:create` in the
payment-service repo (see `.env.example`). The webhook URL registered for the app must be this
site's `/api/payments/webhook` (plural). Do not register any Talenco URL in the Xendit dashboard.
Full variable list: [`env-troubleshooting.md`](env-troubleshooting.md).

## Security decisions

- **Amount is server-side.** The client sends `scheme` only.
- **Identity is the access token.** `access_token` is a unique-indexed UUID; a wrong token looks
  identical to "not found".
- **Webhook authenticity.** HMAC signature, 5-minute timestamp window, constant-time comparison
  (`lib/timing-safe.ts`); two `v1=` values are accepted during secret rotation. Bad signatures are
  rate-limited (20/minute/IP).
- **Idempotency.** `payment_version < order.version` on the update plus the
  `processed_payment_events` primary key make redeliveries and out-of-order events safe.
- **Rate limits.** Checkout 3/hour/IP; order poll and `/my` 30/hour/IP.
- **RLS.** Not required: every query uses the service-role client server-side (`lib/supabase.ts`),
  which bypasses RLS. Enabling RLS is optional defense-in-depth only.

## Known gaps

- No refund flow in this app.
- No reconciliation job: if a webhook is lost, the registration stays `pending` even though the
  order is paid (the order poll reads payment-service but does not write to Supabase).
- `lib/alerts.ts` (`sendOpsAlert`, emails `OPS_ALERT_EMAIL`) exists but nothing calls it yet.
- Charging is in IDR only, shown to the applicant with an approximate JPY amount.

## History

- Until 2026-11-22 the app created Xendit sessions itself (`/api/payment/session`,
  `/api/payment/status`), with a fixed 4x installment plan on top (saved-card charges, a daily
  cron route and an own Xendit webhook).
- 2026-11-22: new payments moved to payment-service (checkout, order poll, signed webhook).
- 2026-12-14: the rest of the direct-Xendit path was removed (PR #40): the old webhook, the
  installment routes and panel, `lib/installments.ts`, `lib/xendit-payments.ts`, and the
  `XENDIT_SECRET_KEY`, `PEEKA_FORWARD_SECRET`, `INSTALLMENT_CRON_SECRET` variables. The
  `installment_plans`/`installments` tables remain as read-only history shown in `/admin`.
