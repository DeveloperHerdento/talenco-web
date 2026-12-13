# Domain logic — the why behind the code

Rationale moved out of code comments on 2026-12-09 (`refactor/code-cleanup`). The code shows _what_; this file keeps _why_.

## Payment-service flow (current)

- **Checkout `app_order_id`** (`app/api/payment/checkout/route.ts`): expired/canceled orders are final on the service side, so a retry needs a fresh id. Ids are deterministic (`reg.id`, `reg.id:2`, `reg.id:3`…) so concurrent retries collapse onto one order.
- **Stable checkout body:** every field must be stable across retries. The service treats a changed body for the same `app_order_id` as `ORDER_CONFLICT`, hence `reg.locale` (not the request locale) and English copy.
- **Scheme change while pending:** the same `app_order_id` still awaiting payment with a different scheme is refused rather than opening a second payable order.
- **`payment_order_id` required:** without it the webhook cannot find the registration, so checkout fails before the browser gets a payable session.
- **`/api/payment/order`:** polled by the browser after Components reports session-complete. It reads through to the service so the UI does not wait for the webhook; the Supabase mirror still changes only via events.
- **`/api/payments/webhook` status:** derived from the order snapshot, not the event type. Events can arrive out of order and several can share a version, so the latest snapshot is the only safe source.
- **Mirror first, dedupe second:** the version guard makes the update idempotent, so a crash between the two steps is healed by the retry instead of losing the update.
- **`payment_status` column:** legacy, still read by `/my`, admin and the email unique index.
- **Signature header:** `x-signature: "v1=<hex>[,v1=<hex>]"`. Two values appear during secret rotation; either may match. Contract: `payment-service/docs/integration/CONTRACT.md`.

## Legacy direct-Xendit installments (`lib/xendit-payments.ts`, `app/api/payment/webhook`)

Only for registrations created before payment-service.

- Xendit calls peeka (peekainsight.com), not this app. Peeka relays the raw payload signed with `PEEKA_FORWARD_SECRET` (`sha256=<hex hmac>`).
- The failed-signature rate limit applies only to requests that already failed the check, so it never throttles real peeka deliveries.
- `reference_id` is `${planId}-${mode}-${timestamp}`; the UUID prefix names the plan. Matching by amount alone would be ambiguous when two registrants on the same scheme charge at once.
- Malformed payloads and unknown/expired/canceled events get **200**: retrying cannot fix them and Xendit would keep retrying.
- `payment.capture` only sees installments 2–4 (installment 1 goes through `payment_session.completed`). It counts every non-paid row, so a plan with an unresolved `manual_pending` row is never marked `completed`.
- Installment 1 completion: if persisting the saved-card token or the installment row fails, the registration is already paid, so a 5xx would not help (the retry short-circuits at "already paid"). An ops alert is sent instead, and the "payment received" email is skipped so the customer is not told installment 1 succeeded while the DB still shows it scheduled.
- `payment_token_id` is present only when the session was created with `allow_save_payment_method: "FORCED"`.
- **Charging** (`lib/installments.ts`): rows are claimed as `charging` before calling Xendit, so a doubled trigger cannot fire two charges. The webhook does the `paid`/`manual_pending` transition. On a charge error the rows go to `manual_pending`, not back to `scheduled`, because the charge may have gone through (e.g. a timeout) and a retry could double-charge. Those rows are flagged for a human to cross-check in Xendit.
- The charge amount is derived server-side from unpaid rows and never accepted from the client.

## Installment schedule (`lib/constants/payment.ts`)

- IDR amounts come from the approved JPY sticker price at ¥1 = Rp112.99 (business-provided rate).
- The JPY equivalent is display-only and safe only before a session is created. Once charged, use `display_amount` from the DB.
- `INSTALLMENT_PAYMENT_DEADLINE` is set by the business per cohort; installment 4 lands exactly on it.
- The schedule splits (deadline − today) into 3 equal gaps instead of a fixed 30-day cadence, which would overshoot the deadline.
- Below `INSTALLMENT_MIN_DAYS_REMAINING` the installment option is hidden.
- Any integer-division remainder goes into the last installment, so the four amounts sum to the full price.

## Registration and admin

- The honeypot is never revealed to whatever filled it. The duplicate-email message is generic so it does not confirm that an email exists.
- A per-email rate limit stops quick resubmits of the same address from different IPs.
- Postgres `23505` on insert means a concurrent request won the race for that email.
- `after()` keeps the function alive for email sends instead of a fire-and-forget promise.
- **Admin auth** (`lib/admin-auth.ts`): one shared password, no user accounts. The cookie is a random token looked up in Redis, so logout revokes the session server-side. In dev (no Redis) it falls back to a deterministic HMAC. The admin login rate limit is tight to slow brute force.
- Logout redirects instead of returning JSON because a plain HTML form posts to it. It uses `NextResponse.redirect()`, since `Response.redirect()` headers are immutable in some runtimes and `Set-Cookie` could fail.
- `lib/admin/status.ts` is the single source of truth for the installment status enum and badge mapping.
- On `/admin`, installment lookups run only for `next_step = "payment"` registrants.
- `/my` logs a query error separately from "no such token".
- `lib/alerts.ts` emails `OPS_ALERT_EMAIL` (when set) about payment states that need a manual check in the Xendit dashboard, in addition to the logger.
- `timingSafeStringEqual` checks length first because `timingSafeEqual` throws on mismatched lengths. Length is not the secret.

## Infra

- `/api/health` is a liveness check only: it touches no dependency and does not import `lib/env.ts`.
- `output: "standalone"` is for the Docker image; Netlify builds fine with it.
- `DEV_ALLOWED_ORIGIN` holds a per-developer ngrok domain. Never hardcode it.
- **Dockerfile build placeholders:** `next build` imports every route and `lib/env.ts` throws on a missing required variable, so the build step gets dummy values. They are not build args, not ENV, and not in the runtime stage. Keep the list in sync with `REQUIRED_SERVER` in `lib/env.ts`; drop it once env validation skips `NEXT_PHASE=phase-production-build`.
- `NEXT_PUBLIC_*` values are inlined at build time (build args); secrets are read at runtime from the compose `env_file`.
- **docker-compose:** the container `PORT` is fixed to 3000, and `.env` `PORT` is the host port. It binds to 127.0.0.1 only, behind host nginx + TLS.
- **CI** also runs on pushes to `develop`/`main` because there is no `deploy.yml` (Netlify builds on push), per HGS-STD 7.1.
- **Marquee CSS:** the track holds two copies of the content, so `translateX(-50%)` loops seamlessly.
