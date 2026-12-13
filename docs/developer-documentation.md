**PT Herdento Global Solusi**

# Talenco Registration & Payment System Documentation

|                      |                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------- |
| **Website**          | talenco.herdento.com (Next.js 16, App Router)                                          |
| **Developed by**     | Full-Stack Web Developer                                                               |
| **Execution Period** | June 2026 – September 2026                                                             |
| **Status**           | Deployed (Live) — installment auto-charge cron and refund flow still pending, see §9.4 |
| **Last Updated**     | 15 September, 2026                                                                     |

## Overview

This document records the build of TalenCo's Global Career Starter Program site: a bilingual
(ja/en) marketing site, a 4-step registration wizard, an embedded Xendit card-payment flow (full
payment and a 4× installment plan), and an internal admin dashboard for tracking registrations
and payments.

### 1. Objectives

Give TalenCo a self-service registration and payment flow — applicants register, choose a
program, and pay by card without staff manually invoicing each one — while giving the TalenCo
team a single dashboard to see who has registered, who has paid, and who needs follow-up.

### 2. Scope

a. **Marketing site**: bilingual (ja/en) landing page, program/course pages, legal pages
(privacy/terms), SEO (sitemap, robots, metadata).
b. **Registration**: a 4-step form (personal info, background, goals, review) with bot protection
(Cloudflare Turnstile) and a personal, token-based status link sent by email.
c. **Payment**: embedded Xendit card payment (Sessions API) — pay in full, or a fixed 4×
installment plan (Sessions API for installment 1, Payments API for installments 2-4,
auto-charged on a schedule).
d. **Admin dashboard**: single-password internal tool to view registrations, inquiries, and
payment/installment status.
e. **Exclusions**: no refund flow yet, no self-serve card replacement for a declined installment,
no automated webhook-reconciliation job — see §9.4 for the full list.

## Technology Overview

### 1. Technology Stack

| Component                | Technology           | Version                        | Purpose                                         |
| ------------------------ | -------------------- | ------------------------------ | ----------------------------------------------- |
| Framework                | Next.js              | 16.2.9 (App Router)            | Application framework, SSR + API routes         |
| UI Library               | React                | 19.2.4                         | Component rendering                             |
| Language                 | TypeScript           | ^5                             | Type safety                                     |
| Styling                  | Tailwind CSS         | ^4                             | Utility-first styling                           |
| Database                 | Supabase (Postgres)  | —                              | Registrations, installment plans/rows           |
| Payments                 | Xendit               | Sessions API + Payments API v3 | Card payment, saved-card installments           |
| Email                    | Resend               | —                              | Confirmation, payment, and reminder emails      |
| Bot protection           | Cloudflare Turnstile | —                              | Registration form abuse prevention              |
| Rate limiting / sessions | Upstash Redis        | —                              | Request rate limits, admin session store        |
| Testing                  | Vitest               | ^3                             | Unit tests for pricing/installment/status logic |
| Deployment               | Netlify              | —                              | Hosting, build, environment variables           |
| Large file storage       | Git LFS              | —                              | `public/assets/testimonies.mp4`                 |

### 2. External Services & Integrations

| Service              | Used for                                                   | Notes                                                                                                |
| -------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Xendit               | Card capture, saved-card tokenization, installment charges | Two surfaces: Sessions API (`lib/xendit.ts`) and Payments API v3 (`lib/xendit-payments.ts`) — see §9 |
| Supabase             | Primary datastore                                          | Service-role client, server-only, no RLS required (see `docs/payment.md` → "RLS")                    |
| Resend               | Transactional email                                        | Registration confirmation, payment received, installment reminders/failures, ops alerts              |
| Upstash Redis        | Rate limiting + admin session store                        | No-op in local dev (`NODE_ENV=development`)                                                          |
| Cloudflare Turnstile | Human verification on the registration form                | Dev-bypass path when no site key is configured                                                       |

## Developed Pages & Routes

### 1. Public Pages

Dashboard/code navigation: `app/[lang]/`.

| Page             | Route                     | Purpose                                                    |
| ---------------- | ------------------------- | ---------------------------------------------------------- |
| Home             | `/{lang}`                 | Landing page — hero, programs, benefits, testimonials, FAQ |
| Course           | `/{lang}/course`          | Curriculum, schedule, pricing schemes                      |
| Register         | `/{lang}/register`        | 4-step registration wizard                                 |
| My Status        | `/{lang}/my?token=`       | Token-based registration/payment status page               |
| Privacy Policy   | `/{lang}/(legal)/privacy` | Privacy policy                                             |
| Terms of Service | `/{lang}/(legal)/terms`   | Terms and conditions                                       |

### 2. API Routes

Code navigation: `app/api/`.

| Route                                 | Method | Purpose                                                                   |
| ------------------------------------- | ------ | ------------------------------------------------------------------------- |
| `/api/register`                       | POST   | Validates and inserts a registration; sends confirmation email            |
| `/api/payment/checkout`               | POST   | Creates the order and payment session in payment-service                  |
| `/api/payment/order`                  | GET    | Polled payment status (reads payment-service)                             |
| `/api/payments/webhook`               | POST   | Signed events from payment-service (HMAC `x-signature`)                   |
| `/api/payment/installment-charge-now` | POST   | Legacy installments only: user-initiated "pay next" / "pay all remaining" |
| `/api/payment/installment-status`     | GET    | Polled installment progress                                               |
| `/api/payment/webhook`                | POST   | Sole authority for marking a payment paid; Xendit calls this              |
| `/api/admin/login`                    | POST   | Admin session login                                                       |
| `/api/admin/logout`                   | POST   | Admin session logout                                                      |

### 3. Admin Panel

Code navigation: `app/admin/`.

| Page      | Route          | Purpose                                                             |
| --------- | -------------- | ------------------------------------------------------------------- |
| Login     | `/admin/login` | Single shared-password login                                        |
| Dashboard | `/admin`       | Registrations + inquiries tables, search, pagination, status badges |

## Data Model

Three Supabase tables. Full migration SQL: `docs/testing-payment.md`.

| Table               | Purpose                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registrations`     | One row per applicant — profile fields, `status` (`pending`\|`paid`\|`failed`\*), `payment_type` (`full`\|`installment`), Xendit session/payment linkage |
| `installment_plans` | One row per registration on the installment path — `status` (`pending`\|`active`\|`completed`\|`failed`\*), saved `payment_token_id`, `card_last4`       |
| `installments`      | 4 rows per plan — `installment_no`, `amount`, `due_date`, `status` (`scheduled`\|`charging`\|`paid`\|`manual_pending`\|`failed`\*)                       |

\* `failed` is defined in each status enum but never actually written by any code path today —
confirmed by a full audit of this codebase. Not a bug (nothing depends on it), but worth knowing
if a stuck/incomplete registration ever needs an admin to unblock re-registration.

## Environment Variables

Enforced at startup by `lib/env.ts` — the app throws on boot if a required one is missing.
Full reference: `docs/env-troubleshooting.md`.

| Variable                                                                               | Required     | Purpose                                                                                          |
| -------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`                                | Yes          | Supabase project + server-only service-role key                                                  |
| `XENDIT_SECRET_KEY`                                                                    | Yes          | Xendit API auth (use `xnd_production_...` in prod)                                               |
| `XENDIT_WEBHOOK_TOKEN`                                                                 | Yes          | Verifies inbound Xendit webhooks — **separate value for test vs. live mode**                     |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL`                                                  | Yes          | Transactional email                                                                              |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`                                   | Yes          | Must be a **read-write** token — a read-only token causes `NOPERM ... evalsha` errors (see §9.5) |
| `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`                               | Yes / Public | Bot protection                                                                                   |
| `ADMIN_PASSWORD`                                                                       | Yes          | Shared admin login password                                                                      |
| `NEXT_PUBLIC_APP_URL`                                                                  | Yes          | Production domain, used in email links                                                           |
| `FORWARD_APP2_URL` / `FORWARD_APP2_SECRET`, `FORWARD_APP3_URL` / `FORWARD_APP3_SECRET` | Optional     | Webhook fan-out to other internal systems — see `docs/WEBHOOK_FANOUT_PLAN.md`                    |
| `FORWARD_TIMEOUT_MS`, `FORWARD_MAX_RETRIES`                                            | Optional     | Fan-out timeout/retry tuning (defaults: 5000ms / 3)                                              |
| `OPS_ALERT_EMAIL`                                                                      | Optional     | Emails payment-reconciliation problems instead of only logging                                   |

## Payment & Business Logic

### 1. Full Payment Flow

Applicant picks a scheme on `/register` → `POST /api/payment/session` creates a Xendit Sessions-API
session (card entered directly in Xendit's embedded iframe — card data never touches this server)
→ Xendit's `payment_session.completed` webhook is the **only** thing that marks a registration
`paid`, after cross-checking the amount/currency against what the server itself recorded when the
session was created.

### 2. Installment Plan Flow

Same Sessions-API session as above for installment 1, opened with
`allow_save_payment_method: "FORCED"` so Xendit returns a reusable card token on the same webhook.
Installments 2–4 charge that saved token via the Payments API v3 (`POST /v3/payment_requests`),
triggered either by the customer ("Pay Next" / "Pay All Remaining" on `/my`) or by the daily
`installment-run-schedule` cron (not yet wired to any trigger — see §9.4).

**Note:** every state transition that must happen exactly once (claiming a payment session,
claiming an installment before charging it) is a single conditional database `UPDATE`, not a
separate read-then-write — this is what prevents a double-click or a retried cron tick from
firing two charges for the same installment.

### 3. Webhook Handling & Security

`POST /api/payment/webhook` verifies Xendit's `x-callback-token` with a constant-time comparison
before parsing the body, then branches on the `event` field:

- `payment_session.completed` → full payment or installment 1
- `payment.capture` → installments 2-4

Optionally fans out the raw payload to other internal systems (`lib/webhook-forward.ts`), each
destination signed with its **own** secret — never the same value as `XENDIT_WEBHOOK_TOKEN`, since
that secret also authenticates inbound calls from Xendit itself.

### 4. Known Gaps / Not Yet Implemented

- **Installment auto-charge lives in payment-service** (`daily-billing` job). The old
  `installment-run-schedule` route was removed on 2026-11-22: it was never wired to a cron, and running
  it next to payment-service could charge the same installment twice.
- **No refund flow.** Planned design: `docs/notes/plans/payment-hardening-plan.md` (local notes). Xendit refunds don't
  require waiting for settlement (payment just needs to be `SUCCEEDED`), but cost an extra
  processing fee on top of the original — see that doc for the full cost/tradeoff breakdown.
- **No webhook-loss reconciliation job.** If a webhook is lost in transit, a registration can stay
  `pending` even though Xendit actually captured payment — needs a periodic job that polls
  Xendit directly for stuck sessions.
- **No self-serve card replacement.** A declined installment can be retried, but always against
  the same saved card — no flow yet to tokenize a different one.

### 5. Deployment Troubleshooting

**`POST /api/register` returns 500 with `UpstashError: NOPERM ... evalsha`**
The Upstash Redis token in use is **read-only**. `@upstash/ratelimit` needs a read-write token to
run its Lua-script-based sliding-window limiter. Fix: in the Upstash console, use the non-readonly
REST token (not `UPSTASH_REDIS_REST_READONLY_TOKEN`), update it in Netlify's environment
variables, and redeploy.

**Testimonial video breaks after deploy**
`public/assets/testimonies.mp4` is tracked via Git LFS (`.gitattributes`). Confirm the deploy
platform actually fetches LFS objects during build — otherwise it only gets the ~133-byte LFS
pointer file instead of the real video.

**Xendit live-mode webhook setup**
Live and test mode have separate webhook URL/token configuration in the Xendit dashboard. Only
two dashboard sections are relevant to this codebase: **Payment Session** (Completed + Expired)
and **Payment Requests V3** — point all of them at
`https://pay.herdento.com/webhooks/xendit` (payment-service, not Talenco; Talenco gets `/api/payments/webhook` from payment-service). Everything else in Xendit's webhook list
(Virtual Accounts, Disbursement, Invoices, E-Wallets, etc.) is unused by this app.

## Changelog

### v0.1 — Marketing site (25 Jun – 24 Aug 2026)

Initial Next.js scaffold, bilingual (ja/en) i18n system, landing page sections (hero, programs,
benefits, testimonials, timeline, FAQ, location), course/curriculum pages, legal pages
(privacy/terms), SEO metadata, responsive layout and navbar.

### v0.2 — Registration form (31 Aug – 1 Sep 2026)

4-step registration wizard with Turnstile bot protection.

### v0.3 — Payment integration, first pass (2 Sep 2026)

Supabase, Resend, and Xendit clients added; `/api/register` and initial `/api/payment` routes;
token-based `/my` status page.

### v0.4 — Payment flow refinement (3–9 Sep 2026)

Separated the registration and payment routes/steps; fixed the Xendit card-session (Components
SDK) integration; added the testimonial video (now Git-LFS-tracked).

### v0.5 — Admin dashboard (11 Sep 2026)

Admin login/logout with a revocable Redis-backed session; registrations and inquiries tables with
pagination and search.

### v0.6 — Installment plan, security hardening, and launch readiness (14–15 Sep 2026)

- Replaced the old down-payment/balance model with a fixed 4× installment plan (Sessions API +
  Payments API v3, auto-charge via `installment-run-schedule`).
- Added the optional webhook fan-out to other internal systems (`lib/webhook-forward.ts`), with
  per-destination secrets, retry, and timeout handling.
- Fixed a bug where a failed database write right after marking an installment paid could
  silently leave the saved card token unpersisted; the success email is now gated on that write
  actually succeeding.
- Fixed `FORWARD_TIMEOUT_MS`/`FORWARD_MAX_RETRIES` ignoring an explicit `0`.
- Added a Vitest test suite (pricing/installment math, admin status derivation, timing-safe
  comparison) and `npm run typecheck`/`npm run test` scripts.
- Removed unused `i18next`/`react-i18next` dependencies and `vercel.json` (deploying to Netlify).
- Added tax-excluded notes to every customer-facing price display.
- Rewrote `README.md` to match the current architecture; added `docs/notes/plans/payment-hardening-plan.md`,
  `docs/WEBHOOK_FANOUT_PLAN.md`, `docs/notes/archive/bridge-talenco-peeka-web.md`, and
  `docs/notes/archive/deployment-and-bridge-steps.md` (now local notes, git-ignored).
- Deployed to Netlify (`talenco.herdento.com`); diagnosed and documented a production `500` on
  `/api/register` caused by a read-only Upstash Redis token.
