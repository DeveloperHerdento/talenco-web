**PT Herdento Global Solusi**

# Talenco Registration & Payment System Documentation

|                      |                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Website**          | talenco.herdento.com (Next.js 16, App Router)                                                                        |
| **Developed by**     | Full-Stack Web Developer                                                                                             |
| **Execution Period** | June 2026 – September 2026 (initial build); payment-service migration and maintenance through December 2026          |
| **Status**           | Deployed (Live) — maintenance mode. Card payments go through payment-service; the legacy installment path is removed |
| **Last Updated**     | 14 December, 2026                                                                                                    |

## Overview

This document describes the platform as it is today: a bilingual (ja/en) marketing site, a 4-step
registration wizard, an embedded card-payment flow (full payment only) that runs through the internal
**payment-service**, and an internal admin dashboard for tracking registrations and payments.

### 1. Objectives

Give TalenCo a self-service registration and payment flow — applicants register, choose a
program, and pay by card without staff manually invoicing each one — while giving the TalenCo
team a single dashboard to see who has registered, who has paid, and who needs follow-up.

### 2. Scope

a. **Marketing site**: bilingual (ja/en) landing page, program/course pages, legal pages
(privacy/terms), SEO (sitemap, robots, metadata).
b. **Registration**: a 4-step form (personal info, background, goals, review) with bot protection
(Cloudflare Turnstile) and a personal, token-based status link sent by email.
c. **Payment**: embedded Xendit card form (Components SDK), **full payment only**. Orders, the
Xendit session and payment results are handled by payment-service; this app creates the checkout,
polls the order, and mirrors the result from a signed webhook. After payment, `/my` shows a thank-you
note and the participant LINE group invite, and a payment-received email is sent.
d. **Admin dashboard**: single-password internal tool to view registrations, inquiries, and
payment status. Registrations that used the retired installment plan keep their installment history
there (read-only).
e. **Exclusions**: no installment plans (retired 2026-12-14), no refund flow, no automated
webhook-reconciliation job — see "Known Gaps" below.

## Technology Overview

### 1. Technology Stack

| Component                | Technology            | Version                                  | Purpose                                                 |
| ------------------------ | --------------------- | ---------------------------------------- | ------------------------------------------------------- |
| Framework                | Next.js               | 16.5.1 (App Router)                      | Application framework, SSR + API routes                 |
| UI Library               | React                 | 19.2.4                                   | Component rendering                                     |
| Language                 | TypeScript            | ^5                                       | Type safety                                             |
| Runtime                  | Node.js               | 24 (`.nvmrc`, Docker `node:24-alpine`)   | Server runtime                                          |
| Styling                  | Tailwind CSS          | ^4                                       | Utility-first styling                                   |
| Animation / icons        | motion, lucide-react  | motion 12, lucide-react 1                | Reveal animations, icons                                |
| Database                 | Supabase (Postgres)   | —                                        | Registrations, event dedupe, legacy installment history |
| Payments                 | payment-service       | HTTP API (`/v1/checkouts`, `/v1/orders`) | Orders and Xendit session; signed webhooks back         |
| Card form                | xendit-components-web | 0.0.x                                    | Embedded card fields (browser only)                     |
| Email                    | Resend                | —                                        | Registration and payment-received emails                |
| Bot protection           | Cloudflare Turnstile  | —                                        | Registration form abuse prevention                      |
| Rate limiting / sessions | Upstash Redis         | —                                        | Request rate limits, admin session store                |
| Testing                  | Vitest                | ^5                                       | Unit tests (pricing, status, env, signature, webhook)   |
| CI                       | GitHub Actions        | shared `ci-node` workflow                | Runs on pull requests and pushes to `develop`/`main`    |
| Deployment               | Netlify (current)     | —                                        | Hosting, build, environment variables                   |
| Container                | Docker + compose      | Next.js standalone                       | Alternative deployment, see `DEPLOYMENT.md`             |
| Large file storage       | Git LFS               | —                                        | `public/assets/testimonies.mp4`                         |

Dependabot (npm, GitHub Actions, Docker) opens its pull requests against `develop`.

### 2. External Services & Integrations

| Service              | Used for                                               | Notes                                                                                                      |
| -------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| payment-service      | Checkout/order creation, order status, signed webhooks | Client in `lib/payment-service.ts`; env `PAYMENT_SERVICE_URL`, `PAYMENT_APP_KEY`, `PAYMENT_WEBHOOK_SECRET` |
| Xendit               | Card capture                                           | Reached only through payment-service; this app holds no Xendit key and receives no Xendit webhook          |
| Supabase             | Primary datastore                                      | Service-role client, server-only, no RLS required (see `payment.md` → "Security decisions")                |
| Resend               | Transactional email                                    | Registration confirmation, payment received                                                                |
| Upstash Redis        | Rate limiting + admin session store                    | No-op in local dev (`NODE_ENV=development`)                                                                |
| Cloudflare Turnstile | Human verification on the registration form            | Dev-bypass path when no site key is configured                                                             |

## Developed Pages & Routes

### 1. Public Pages

Dashboard/code navigation: `app/[lang]/`.

| Page             | Route                     | Purpose                                                                    |
| ---------------- | ------------------------- | -------------------------------------------------------------------------- |
| Home             | `/{lang}`                 | Landing page — hero, programs, benefits, testimonials, FAQ                 |
| Course           | `/{lang}/course`          | Curriculum, schedule, pricing schemes                                      |
| Register         | `/{lang}/register`        | 4-step registration wizard                                                 |
| My Status        | `/{lang}/my?token=`       | Token-based status; payment step; thank-you note and LINE invite once paid |
| Privacy Policy   | `/{lang}/(legal)/privacy` | Privacy policy                                                             |
| Terms of Service | `/{lang}/(legal)/terms`   | Terms and conditions                                                       |

### 2. API Routes

Code navigation: `app/api/`.

| Route                   | Method | Purpose                                                                                               |
| ----------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `/api/health`           | GET    | Liveness check (Docker healthcheck); touches no dependency                                            |
| `/api/register`         | POST   | Validates and inserts a registration; sends confirmation email                                        |
| `/api/payment/checkout` | POST   | Creates (or resumes) the order and card session in payment-service                                    |
| `/api/payment/order`    | GET    | Polled order status (reads payment-service; never writes)                                             |
| `/api/payments/webhook` | POST   | Signed events from payment-service (`x-timestamp` + HMAC `x-signature`); sole writer of payment state |
| `/api/admin/login`      | POST   | Admin session login                                                                                   |
| `/api/admin/logout`     | POST   | Admin session logout                                                                                  |

### 3. Admin Panel

Code navigation: `app/admin/`.

| Page      | Route          | Purpose                                                             |
| --------- | -------------- | ------------------------------------------------------------------- |
| Login     | `/admin/login` | Single shared-password login                                        |
| Dashboard | `/admin`       | Registrations + inquiries tables, search, pagination, status badges |

## Data Model

Four Supabase tables. Full SQL: `database-migration.md`.

| Table                      | Purpose                                                                                                                                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registrations`            | One row per applicant — profile fields, `status` (`pending`\|`paid`\|`failed`\*), `scheme`, `payment_type` (`full`; legacy rows may hold `installment`), and the payment-service mirror: `payment_order_id`, `payment_status`, `payment_version`, `installments_paid`, `display_amount`, `paid_at` |
| `processed_payment_events` | One row per processed webhook event id; dedupes redeliveries                                                                                                                                                                                                                                       |
| `installment_plans`        | **Read-only history** of the retired installment path, shown in `/admin`; no new writes                                                                                                                                                                                                            |
| `installments`             | **Read-only history**, 4 rows per legacy plan (`INSTALLMENT_COUNT = 4` is kept for this view); no new writes                                                                                                                                                                                       |

\* `failed` is defined in the status enums but is not written by any code path today. Not a bug
(nothing depends on it), but worth knowing if a stuck registration ever needs an admin to unblock
re-registration.

## Environment Variables

Enforced at startup by `lib/env.ts` — the app throws on boot if a required one is missing (builds on
GitHub Actions fill placeholders). Every variable is listed in `.env.example`; reference:
`env-troubleshooting.md`.

| Variable                                                           | Required | Purpose                                                                                                                |
| ------------------------------------------------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`            | Yes      | Supabase project + server-only service-role key                                                                        |
| `PAYMENT_SERVICE_URL`, `PAYMENT_APP_KEY`, `PAYMENT_WEBHOOK_SECRET` | Yes      | payment-service base URL, app key, and the secret that signs its webhook events                                        |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL`                              | Yes      | Transactional email                                                                                                    |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`               | Yes      | Must be a **read-write** token — a read-only token causes `NOPERM ... evalsha` errors (see Deployment Troubleshooting) |
| `TURNSTILE_SECRET_KEY`                                             | Yes      | Bot protection (server)                                                                                                |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`                                   | Public   | Turnstile widget; empty = dev-bypass path                                                                              |
| `ADMIN_PASSWORD`                                                   | Yes      | Shared admin login password                                                                                            |
| `NEXT_PUBLIC_APP_URL`                                              | Yes      | Production domain, used in email links and the payment return URL                                                      |
| `OPS_ALERT_EMAIL`                                                  | Optional | Recipient for `sendOpsAlert` (`lib/alerts.ts`); nothing calls it yet                                                   |
| `DEV_ALLOWED_ORIGIN`                                               | Optional | Local ngrok domain for `allowedDevOrigins`                                                                             |

The Docker compose server `.env` additionally uses `COMPOSE_PROJECT_NAME`, `IMAGE` and `PORT`
(see `DEPLOYMENT.md`).

## Payment & Business Logic

Detail: `payment.md` (flow, security), `architecture/domain-logic.md` (why), `testing-payment.md`.

### 1. Full Payment Flow

Applicant registers, then opens `/my?token=` from the email, picks a scheme (Online or On-Site) and
clicks "Enter Card Details" → `POST /api/payment/checkout` creates a ONE_TIME order in payment-service
(charged in IDR; the JPY display amount is stored on the registration) → the card is entered in
Xendit's embedded iframe (card data never touches this server) → on `session-complete` the browser
polls `GET /api/payment/order` → payment-service calls `POST /api/payments/webhook`, which marks the
registration `paid` and sends the payment-received email. The amount always comes from
`PROGRAM_FEES`, never from the client.

### 2. Webhook Handling & Security

`POST /api/payments/webhook` verifies `x-timestamp`/`x-signature` (HMAC-SHA256 over
`<timestamp>.<raw body>`, 5-minute window, constant-time compare, two signatures accepted during
secret rotation) before parsing the body. It then updates `registrations` from the order snapshot only
when `order.version` is newer than `payment_version`, records the event id in
`processed_payment_events`, and emails once per event. The order status → `payment_status` mapping is
in `payment.md`.

### 3. Installments (retired)

The fixed 4x installment plan and its direct-Xendit code were removed on 2026-12-14. Existing
`installment_plans`/`installments` rows are history only and are still listed in `/admin`.

### 4. Known Gaps / Not Yet Implemented

- **No refund flow.**
- **No webhook-loss reconciliation job.** If a webhook is lost, a registration can stay `pending`
  even though payment-service has a paid order; the order poll reads payment-service but does not
  write to Supabase.
- **`sendOpsAlert` is unused.** `lib/alerts.ts` and `OPS_ALERT_EMAIL` exist but no code path
  triggers an alert.
- **No CSP/security headers and no error monitoring** — only structured JSON logs (`lib/logger.ts`).
- **Automated test coverage is partial:** pricing, admin status, env validation, the payment-service
  client/signature, timing-safe compare and the payment webhook. The other routes have no tests.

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

**Payment webhook never arrives**
Xendit talks only to payment-service. The webhook URL registered for the Talenco app in
payment-service must be this site's `/api/payments/webhook` (plural), and `PAYMENT_WEBHOOK_SECRET`
must match the app's secret. A `401` in the logs (`Payment event: invalid signature`) means a secret
or clock mismatch. Do not register any Talenco URL in the Xendit dashboard.

## Git Flow

Task branches are cut from `develop` and merged back by pull request (squash). A release is a
`develop` → `main` pull request merged with a merge commit; a production hotfix is branched from
`main`. `docs/` is tracked in git (PDFs and `docs/notes/` are git-ignored).

## Changelog

Entries v0.1 to v0.6 describe the code as it was at that time; parts of it (direct Xendit calls,
installments, webhook fan-out) were later removed.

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

### v0.7 — payment-service migration and legacy removal (22 Nov – 14 Dec 2026)

- Payments moved to payment-service: `lib/payment-service.ts`, `POST /api/payment/checkout`,
  `GET /api/payment/order` and the signed `POST /api/payments/webhook` (version-guarded mirror plus
  `processed_payment_events` dedupe).
- Removed the legacy direct-Xendit path (PR #40): the old Xendit webhook, `installment-charge-now`,
  `installment-status` (and, earlier, `installment-session` and `installment-run-schedule`),
  `lib/installments.ts`, `lib/xendit-payments.ts`, `lib/emails/installments.ts`, the installment
  panel, and the `XENDIT_SECRET_KEY`, `PEEKA_FORWARD_SECRET`, `INSTALLMENT_CRON_SECRET` variables.
  Checkout is full payment only; the installment tables remain as read-only history in `/admin`.
- `/my` shows paid users the thank-you note and the LINE group invite.
- Dependency upgrades: Next.js 16.5.1, React 19.2.4, Vitest 5, `@types/node` 24, Node 24 (Docker
  `node:24-alpine`), plus motion 12, lucide-react 1.89 and xendit-components-web 0.0.47 via sync PR #44.
- Repository aligned with the company standard: CI workflow, PR template, CODEOWNERS, Dependabot
  targeting `develop`, `.env.example`, `.nvmrc`, Docker image + `docker-compose.yml`, `/api/health`.
- `docs/` is now tracked in git; documentation refreshed to match the code.
