# Domain logic — the why behind the code

Rationale moved out of code comments on 2026-12-09 (`refactor/code-cleanup`). The code shows _what_; this file keeps _why_.

## Payment-service flow (current)

- **Checkout `app_order_id`** (`app/api/payment/checkout/route.ts`): expired/canceled orders are final on the service side, so a retry needs a fresh id. Ids are deterministic (`reg.id`, `reg.id:2`, `reg.id:3`…) so concurrent retries collapse onto one order.
- **Stable checkout body:** every field must be stable across retries. The service treats a changed body for the same `app_order_id` as `ORDER_CONFLICT`, hence `reg.locale` (not the request locale) and English copy.
- **Scheme change while pending:** the same `app_order_id` still awaiting payment with a different scheme is rejected by payment-service (`409`) and shown as "payment in progress" rather than opening a second payable order.
- **`payment_order_id` required:** without it the webhook cannot find the registration, so checkout returns 502 if saving it fails and the browser never gets the session.
- **`/api/payment/order`:** polled by the browser after Components reports session-complete. It reads through to the service so the UI does not wait for the webhook; the Supabase mirror still changes only via events.
- **`/api/payments/webhook` status:** derived from the order snapshot, not the event type. Events can arrive out of order and several can share a version, so the latest snapshot is the only safe source.
- **Mirror first, dedupe second:** the version guard makes the update idempotent, so a crash between the two steps is healed by the retry instead of losing the update.
- **`payment_status` column:** a mirror of the order status written only by the webhook (and reset by checkout for a new order); no page reads it. `status` and `paid_at` are what `/my` and `/admin` use.
- **Signature header:** `x-signature: "v1=<hex>[,v1=<hex>]"`. Two values appear during secret rotation; either may match. Contract: `payment-service/docs/integration/CONTRACT.md`.

## Pricing (`lib/constants/payment.ts`)

- IDR amounts come from the approved JPY sticker price at ¥1 = Rp112.99 (business-provided rate).
- The JPY equivalent is display-only and safe only before a session is created. Once charged, use `display_amount` from the DB.

## Registration and admin

- The honeypot is never revealed to whatever filled it. The duplicate-email message is generic so it does not confirm that an email exists.
- A per-email rate limit stops quick resubmits of the same address from different IPs.
- Postgres `23505` on insert means a concurrent request won the race for that email.
- `after()` keeps the function alive for email sends instead of a fire-and-forget promise.
- **Admin auth** (`lib/admin-auth.ts`): one shared password, no user accounts. The cookie is a random token looked up in Redis, so logout revokes the session server-side. In dev (no Redis) it falls back to a deterministic HMAC. The admin login rate limit is tight to slow brute force.
- Logout redirects instead of returning JSON because a plain HTML form posts to it. It uses `NextResponse.redirect()`, since `Response.redirect()` headers are immutable in some runtimes and `Set-Cookie` could fail.
- `lib/admin/status.ts` is the single source of truth for the installment status enum and badge mapping. Installments were retired on 2026-12-14; `installment_plans`/`installments` stay as read-only history shown in `/admin` (`INSTALLMENT_COUNT = 4` is kept only for that view).
- On `/admin`, installment lookups run only for `next_step = "payment"` registrants.
- `/my` logs a query error separately from "no such token".
- `lib/alerts.ts` emails `OPS_ALERT_EMAIL` (when set) about payment states that need a manual check in the Xendit dashboard, in addition to the logger. Nothing calls `sendOpsAlert` yet.
- `timingSafeStringEqual` checks length first because `timingSafeEqual` throws on mismatched lengths. Length is not the secret.

## Infra

- `/api/health` is a liveness check only: it touches no dependency and does not import `lib/env.ts`.
- `output: "standalone"` is for the Docker image; Netlify builds fine with it.
- `DEV_ALLOWED_ORIGIN` holds a per-developer ngrok domain. Never hardcode it.
- **Dockerfile build placeholders:** `next build` imports every route and `lib/env.ts` throws on a missing required variable, so the build step gets dummy values. They are not build args, not ENV, and not in the runtime stage. Keep the list in sync with `REQUIRED_SERVER` in `lib/env.ts`; drop it once env validation skips `NEXT_PHASE=phase-production-build`.
- `NEXT_PUBLIC_*` values are inlined at build time (build args); secrets are read at runtime from the compose `env_file`.
- **docker-compose:** the container `PORT` is fixed to 3000, and `.env` `PORT` is the host port. It binds to 127.0.0.1 only, behind host nginx + TLS.
- **Node 24:** `.nvmrc`, `engines` and both Dockerfile stages (`node:24-alpine`) match; Dependabot targets `develop` and skips major Node bumps for the Dockerfile.
- **CI** also runs on pushes to `develop`/`main` because there is no `deploy.yml` (Netlify builds on push), per HGS-STD 7.1.
- **Marquee CSS:** the track holds two copies of the content, so `translateX(-50%)` loops seamlessly.
