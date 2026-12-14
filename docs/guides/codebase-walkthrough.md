# TalenCo — Full Project Learning Guide

> A complete reference for understanding Next.js 16, this project's real architecture, data flow,
> security, and third-party configuration. Every example below is traced to an actual file in this
> repo — if you find one that isn't, the code has moved and this doc needs a fix.
>
> Payments go through **payment-service** (a separate internal service that talks to Xendit).
> This app never calls Xendit directly and holds no Xendit key. Checkout is full payment only.

---

## Table of Contents

1. [Next.js 16 App Router — Core Concepts](#1-nextjs-16-app-router--core-concepts)
2. [Project File Structure](#2-project-file-structure)
3. [Shared Libraries (lib/)](#3-shared-libraries-lib)
4. [i18n — How Locale Routing Actually Works](#4-i18n--how-locale-routing-actually-works)
5. [API Routes — How They Work](#5-api-routes--how-they-work)
6. [Pages & Components](#6-pages--components)
7. [Security Layers](#7-security-layers)
8. [Full User Flow](#8-full-user-flow)
9. [Third-Party Configuration (Step by Step)](#9-third-party-configuration-step-by-step)
10. [Environment Variables Reference](#10-environment-variables-reference)
11. [Deployment](#11-deployment)

---

## 1. Next.js 16 App Router — Core Concepts

### What is the App Router?

Next.js uses the **App Router** (inside `app/`). Every file called `page.tsx` becomes a route.
Every file called `route.ts` becomes an API endpoint. This project also uses a **dynamic segment**
folder, `[lang]`, so every page lives under a locale prefix:

```
app/
  [lang]/
    page.tsx              → GET /ja, GET /en
    register/page.tsx     → GET /ja/register, GET /en/register
    my/page.tsx            → GET /ja/my, GET /en/my
  api/
    register/route.ts      → POST /api/register   (not locale-prefixed — API routes live outside [lang])
```

### Server vs Client Components

The most important concept in Next.js. Everything is a Server Component by default.

|                         | Server Component                                     | Client Component                       |
| ----------------------- | ---------------------------------------------------- | -------------------------------------- |
| Runs on                 | Server (Node.js)                                     | Browser + Server (SSR)                 |
| Can use                 | Database, secrets, `async/await`                     | `useState`, `useEffect`, browser APIs  |
| Can NOT use             | `useState`, `useEffect`, browser APIs                | Direct DB access, secret env vars      |
| Default                 | Yes                                                  | Must add `"use client"` at top         |
| Example in this project | `app/[lang]/my/page.tsx` (queries Supabase directly) | `components/register/RegisterForm.tsx` |

```tsx
// Server Component — app/[lang]/my/page.tsx (trimmed)
export default async function MyRegistrationPage({ params, searchParams }) {
  const { data: reg } = await supabase.from("registrations").select("...")...
  return <RegistrationStatus ... />
}

// Client Component — components/register/RegisterForm.tsx
"use client"
export function RegisterForm() {
  const [step, setStep] = useState(0)   // useState works here
  ...
}
```

### API Routes

Files named `route.ts` inside `app/api/` export functions named after HTTP methods:

```ts
// app/api/register/route.ts
export async function POST(request: NextRequest) {
  const body = await request.json();
  return Response.json({
    registrationId: reg.id,
    accessToken: reg.access_token,
  });
}
```

They run **server-side only** — safe to touch secrets, the Supabase service-role key, the payment-service app
key, etc.

### `params` and `searchParams` are Promises

Next.js 16 makes route params and search params async — every page/layout in this project awaits
them:

```ts
// app/[lang]/my/page.tsx
export default async function MyRegistrationPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { lang } = await params;
  const { token } = await searchParams;
  ...
}
```

---

## 2. Project File Structure

```
talenco-web/
├── app/
│   ├── [lang]/                       # Every page lives under a locale segment
│   │   ├── layout.tsx                # Loads the dictionary, sets <html lang>, JSON-LD, fonts
│   │   ├── page.tsx                  # Landing page
│   │   ├── course/page.tsx           # Program curriculum
│   │   ├── register/page.tsx         # 4-step registration wizard
│   │   ├── my/page.tsx               # Token-based status page + payment entry point
│   │   └── (legal)/{privacy,terms}/page.tsx
│   │
│   ├── admin/                        # Not locale-prefixed; auth-gated by layout.tsx
│   │   ├── layout.tsx, loading.tsx
│   │   ├── login/page.tsx
│   │   └── page.tsx                  # Registrations + inquiries dashboard
│   │
│   ├── api/                          # NOT locale-prefixed
│   │   ├── health/route.ts           # GET  — liveness check (Docker healthcheck)
│   │   ├── register/route.ts         # POST /api/register
│   │   ├── payment/
│   │   │   ├── checkout/route.ts     # POST — creates the order + card session in payment-service
│   │   │   └── order/route.ts        # GET  — polled by the client for the order status
│   │   ├── payments/
│   │   │   └── webhook/route.ts      # POST — signed events from payment-service
│   │   └── admin/{login,logout}/route.ts
│   │
│   ├── global-not-found.tsx
│   ├── globals.css
│   └── robots.ts / sitemap.ts
│
├── components/
│   ├── admin/        AdminTable, AdminTabs, InquiriesTable, RegistrationRow, Pager, SearchInput, ...
│   ├── course/       Curriculum + scheme content (CourseSchemes.tsx has the JPY sticker prices)
│   ├── docs/         DocHero/DocLayout/DocSidebar — shared shell for course + /my pages
│   ├── layout/       Navbar, Footer, LangToggle, MobileDrawer, Logo
│   ├── payment/      PaymentStep, InitialPaymentPanel, PaymentSuccessBadge, LineGroupInvite,
│   │                 SecurityDisclaimer, useXenditCardSession.ts (hook), pollPaymentStatus.ts
│   ├── register/     RegisterForm, RegisterSidebar, Steps, Fields
│   ├── sections/     Landing page sections
│   └── ui/           Button, Reveal, FadeUp, SectionHeading, ...
│
├── lib/
│   ├── constants/     Static content, nav links, and PROGRAM_FEES pricing logic (payment.ts)
│   ├── i18n/          locales.ts, dictionary.ts, get-dictionary.ts, dictionaries/{en,ja}.ts
│   ├── admin/         status.ts (admin status badges), usePaginatedList, useLoadingPulse
│   ├── emails/        layout.ts (logo header), payment.ts (payment-received email)
│   ├── env.ts             Server-only env var validation (throws at import time)
│   ├── supabase.ts        Supabase client (service-role key)
│   ├── payment-service.ts payment-service client + webhook signature check
│   ├── admin-auth.ts      Admin session cookie (Redis-backed)
│   ├── ratelimit.ts       Upstash rate limiters (no-op in dev)
│   ├── redis.ts           Upstash Redis client (null in dev)
│   ├── resend.ts          Resend email client
│   ├── alerts.ts          sendOpsAlert() — ops email helper (not called anywhere yet)
│   ├── logger.ts          Structured JSON logger
│   ├── request.ts         getClientIp() / getClientIpFromHeaders()
│   ├── html.ts            htmlEscape() — XSS prevention for emails
│   └── timing-safe.ts     Constant-time string comparison
│
├── hooks/            useMobile.ts, useScrolled.ts
├── proxy.ts          Locale routing (see section 4) — this project has NO middleware.ts
├── next.config.ts    output: "standalone", globalNotFound, allowedDevOrigins from DEV_ALLOWED_ORIGIN
├── Dockerfile, docker-compose.yml
└── package.json
```

Everything is driven off one `registrations` row per applicant (schema in `../architecture/database.md`).
The `installment_plans` and `installments` tables are kept only as read-only history that `/admin`
still displays; nothing writes to them any more.

---

## 3. Shared Libraries (`lib/`)

### `lib/env.ts` — Environment Variable Validation

**Purpose:** crash at import time if any required key is missing, so a bad deploy fails the whole
build instead of failing one request at a time in production.

```ts
import "server-only";

const REQUIRED_SERVER = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "TURNSTILE_SECRET_KEY",
  "ADMIN_PASSWORD",
  "PAYMENT_SERVICE_URL",
  "PAYMENT_APP_KEY",
  "PAYMENT_WEBHOOK_SECRET",
] as const;

const REQUIRED_PUBLIC = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_APP_URL",
] as const;
```

A missing variable throws `Missing required environment variable: <KEY>`. The one exception: when
`GITHUB_ACTIONS=true` during `next build` (`NEXT_PHASE=phase-production-build`), placeholders are
filled in so CI can build without secrets. `OPS_ALERT_EMAIL` is optional (`env.opsAlertEmail` is
`null` when empty).

`import "server-only"` is a real npm package whose module body throws if it's ever pulled into a
client bundle — a compile-time guard against accidentally shipping secrets to the browser.

### `lib/supabase.ts` — Database Client

Uses the **service-role key**, server-only, everywhere in this codebase. The service-role key
bypasses Row Level Security entirely — that's fine because the browser never talks to Supabase
directly, only through these API routes.

### `lib/ratelimit.ts` — Rate Limiting (with a dev no-op)

```ts
const noop = { limit: async () => ({ success: true }) } as unknown as Ratelimit;
const isDev = process.env.NODE_ENV === "development";
const redis = isDev
  ? null
  : new Redis({ url: env.upstashRedisUrl, token: env.upstashRedisToken });

function make(build: () => Ratelimit): Ratelimit {
  return isDev ? noop : build();
}
```

**This means local dev never touches Upstash at all** — every `.limit()` call just returns
`{ success: true }` immediately when `NODE_ENV=development`. You don't need an Upstash account to
run this project locally.

Six limiters exist:

| Limiter                | Limit            | Used by                                                   |
| ---------------------- | ---------------- | --------------------------------------------------------- |
| `registerLimiter`      | 5 / hour / IP    | `POST /api/register`                                      |
| `emailRegisterLimiter` | 1 / 24 h / email | `POST /api/register`                                      |
| `checkoutLimiter`      | 3 / hour / IP    | `POST /api/payment/checkout`                              |
| `adminLoginLimiter`    | 10 / hour / IP   | `POST /api/admin/login`                                   |
| `statusLimiter`        | 30 / hour / IP   | `GET /api/payment/order`, the `/my` page                  |
| `webhookLimiter`       | 20 / minute / IP | `POST /api/payments/webhook` (only after a bad signature) |

### `lib/html.ts` — XSS Prevention in Emails

```ts
export function htmlEscape(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
```

Every confirmation email interpolates the registrant's name via `htmlEscape()` — without it, a
name containing `<script>` would render (and potentially execute) in an HTML-rendering mail
client.

### `lib/request.ts` — IP Extraction

`getClientIp(request: NextRequest)` (API routes) and `getClientIpFromHeaders(headers: Headers)`
(Server Components, which don't get a `NextRequest`) both read `x-forwarded-for` and take the
first (leftmost = original client) value.

### `lib/payment-service.ts` — payment-service Client

A thin `fetch` wrapper around payment-service. Every call sends `x-app-key: PAYMENT_APP_KEY`, has a
15 s timeout and `cache: "no-store"`; a non-2xx response becomes a `PaymentServiceError(status, code, message)`.

| Export                 | payment-service call          | Used by                                       |
| ---------------------- | ----------------------------- | --------------------------------------------- |
| `createCheckout(req)`  | `POST /v1/checkouts`          | `/api/payment/checkout`                       |
| `getOrder(orderId)`    | `GET /v1/orders/{id}`         | `/api/payment/checkout`, `/api/payment/order` |
| `verifyPaymentEvent()` | — (local HMAC check)          | `/api/payments/webhook`                       |
| `chargeNow()`          | `POST /v1/orders/{id}/charge` | not called by this app                        |

The card form is still Xendit's embedded Components widget, but the **Components SDK key** comes
from payment-service (`components_sdk_key` in the checkout response), not from this app. Card data
goes from the browser straight to Xendit's iframe and never touches this server.

`verifyPaymentEvent(raw, timestamp, signature)` recomputes `HMAC-SHA256(PAYMENT_WEBHOOK_SECRET,
"<timestamp>.<raw body>")`, rejects timestamps more than 300 s from now, and accepts a
comma-separated `x-signature` (`v1=<hex>[,v1=<hex>]`, two values during secret rotation) if any
entry matches in constant time.

## 4. i18n — How Locale Routing Actually Works

There is **no i18next runtime and no `locales/*.json` tree**. Locale handling is three small
pieces:

**`proxy.ts`** (runs on every request, replaces `middleware.ts`):

```ts
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === "/") {
    const saved = request.cookies.get(LOCALE_COOKIE)?.value;
    const locale = saved && isLocale(saved) ? saved : DEFAULT_LOCALE;
    return NextResponse.redirect(new URL(`/${locale}`, request.url)); // "/" → "/en" or "/ja"
  }

  const segment = pathname.split("/")[1];
  if (isLocale(segment)) {
    const response = NextResponse.next();
    response.cookies.set(LOCALE_COOKIE, segment, {
      path: "/",
      maxAge: LOCALE_COOKIE_MAX_AGE,
    });
    return response; // remembers the choice
  }

  return NextResponse.rewrite(new URL(`/__not-found${pathname}`, request.url)); // unknown segment → 404
}
```

**`lib/i18n/get-dictionary.ts`** — lazily imports the right translation module per locale:

```ts
const dictionaries: Record<Locale, () => Promise<Dictionary>> = {
  en: () => import("@/lib/i18n/dictionaries/en").then((m) => m.default),
  ja: () => import("@/lib/i18n/dictionaries/ja").then((m) => m.default),
};
export function getDictionary(locale: Locale): Promise<Dictionary> {
  return dictionaries[locale]();
}
```

**`app/[lang]/layout.tsx`** awaits `getDictionary(lang)` once per request and passes pieces of it
down as props (`<Navbar dict={dict.nav} locale={lang} />`) — everything is resolved server-side
before the page ever reaches the browser, so there's no client-side translation-loading flash.

Switching language means navigating to the other `/[lang]` prefix (see `LangToggle.tsx`) — it's a
real route change, not a client-side string swap.

---

## 5. API Routes — How They Work

### `POST /api/register`

```
Request arrives
  ↓ rate limit (registerLimiter, 5/hr/IP)          → 429 if blocked
  ↓ parse JSON body                                 → 400 if malformed
  ↓ honeypot check (_hp field)                       → bot? return a fake success, no 4xx/5xx signal
  ↓ Zod schema validation                            → 400 if invalid
  ↓ per-email rate limit (emailRegisterLimiter)      → 429 if this email registered in the last 24h
  ↓ [PARALLEL] Turnstile verify + duplicate-email lookup
  ↓ INSERT into registrations (access_token auto-generated by the DB default)
  ↓ send confirmation email via after() (fire-and-forget, survives function freeze)
  ↓ return { registrationId, accessToken }
```

**Honeypot** — a hidden field real users never fill in but bots that auto-fill forms do:

```ts
const hp = (body as Record<string, unknown>)?._hp;
if (typeof hp === "string" && hp.length > 0) {
  return Response.json({
    registrationId: "00000000-0000-0000-0000-000000000000",
  }); // fake success
}
```

**Why Turnstile + duplicate-check run in parallel:**

```ts
const [turnstileOk, dupResult] = await Promise.all([
  verifyTurnstile(data.turnstileToken, ip, turnstileSecret),
  supabase
    .from("registrations")
    .select("id, status")
    .eq("email", data.email)
    .neq("status", "failed")
    .maybeSingle(),
]);
```

Independent operations — no reason to wait for one before starting the other.

### `POST /api/payment/checkout`

Called from `/my` when the applicant clicks "Enter Card Details". Body: `{ accessToken, scheme }`
(`scheme` is `online` or `onsite`). **The amount is never client-supplied** — the server looks it up
with `resolveAmount()` in `lib/constants/payment.ts`.

```
rate limit (checkoutLimiter, 3/hr/IP)            → 429
parse + Zod (accessToken uuid, scheme enum)      → 400
SELECT registration by access_token              → 404 if none
status already "paid"                            → 409
existing payment_order_id? getOrder():
  EXPIRED / CANCELED  → new app_order_id (<reg.id>:2, :3, ...)
  AWAITING_PAYMENT    → reuse the same app_order_id (idempotent retry)
  anything else       → 409 "payment already in progress"
createCheckout({ type: "ONE_TIME", mode: "COMPONENTS", currency: "IDR", amount, ... })
UPDATE registrations: scheme, payment_type = "full", display_amount (JPY),
  and on a new order: payment_order_id, payment_status = null, payment_version = 0, installments_paid = 0
→ { orderId, sdkKey, expiresAt, amount, currency }
```

Failures talking to payment-service return `502`; a `409` from the service is shown as "payment in
progress". The rationale for the deterministic `app_order_id` is in
`docs/architecture/domain-logic.md`.

### `GET /api/payment/order?token=`

Rate-limited (`statusLimiter`). Finds the registration by `access_token`, reads the order from
payment-service and returns `{ status }` (an `OrderStatus` such as `COMPLETED`). The browser polls it
after Xendit's `session-complete` event, so the UI does not have to wait for the webhook. `404`
without a token match or order id, `502` if payment-service is unreachable. It never writes to
Supabase.

### `POST /api/payments/webhook`

payment-service calls this when an order changes. It is the **only** writer of payment state on
`registrations` and the sole authority for marking a registration paid. Register this URL when
creating the app in payment-service (`create-app --webhook-url`); do not register any Talenco URL in
the Xendit dashboard (Xendit talks to payment-service only).

```
read the raw body
verifyPaymentEvent(raw, x-timestamp, x-signature)  → 401 (rate-limited by webhookLimiter)
Zod parse the event; malformed → log + 200 { received: true }
find registration by payment_order_id             → none: log + 200
UPDATE registrations (mirror of the order snapshot)
       WHERE payment_order_id = order.id AND payment_version < order.version
INSERT processed_payment_events(id)               → 23505 = already processed, 200 and stop
payment.succeeded on a ONE_TIME order → sendPaidEmail() (once per event id)
→ 200 { received: true }
```

The mirror maps the order status to `payment_status` (`AWAITING_PAYMENT → pending`,
`ACTIVE → active`, `COMPLETED → paid`, `PAST_DUE → past_due`, `CANCELED → canceled`,
`EXPIRED → null`). For `active` or `paid` it also sets `status = "paid"` and `paid_at` (earliest
succeeded payment, else now). The `payment_version < order.version` guard makes the update
idempotent and ignores out-of-order events.

---

## 6. Pages & Components

### `components/payment/useXenditCardSession.ts` — Shared Payment Hook

`PaymentStep` uses this hook:

```
start(createSession) → POST /api/payment/checkout → mount xendit-components-web with the returned sdkKey
  → listen for: init (render the card form), submission-ready/not-ready,
    session-complete (→ confirmPaid() poll, then onPaid()), session-expired-or-canceled, fatal-error

pay() → components.submit()   // triggers the card charge
```

If `CARDS` isn't an active channel on the business account, `handleInit` falls back to
`components.createChannelPickerComponent()` (full channel picker) instead of a hard error.

`PaymentStep` passes `confirmPaid` = `pollPaymentStatus(...)`, which polls `GET /api/payment/order`
(8 attempts, 1.2 s apart) until the status is `COMPLETED` or `ACTIVE`.

### `components/register/RegisterForm.tsx` — 4-Step Wizard

Client Component (`"use client"`) — uses `useState` for form data/step/errors, `useRef` for the
Turnstile token (no need to re-render the whole form every time a CAPTCHA token arrives), and
renders the Cloudflare Turnstile widget explicitly once the user reaches the final step.

On submit, `nextStep: "payment"` vs `"info"` decides what the confirmation email says — but either
way `RegisterForm` itself always finishes by showing a thank-you screen; the actual payment step
happens later, from the `/[lang]/my?token=` link in that email (see `InitialPaymentPanel`), not
inline in the wizard.

### `app/[lang]/my/page.tsx` — Status Page

Server Component, rate-limited by `statusLimiter`. Looks up the registration by `?token=`, then:

- shows the registration card (program, "Full Payment", fee in JPY excluding tax, reference number
  `TC-<first 8 chars of id>`, and amount paid / payment date once paid) unless payment is still due;
- when `status = "paid"`: adds a thank-you note and the `LineGroupInvite` (participant LINE group);
- when `status !== "paid"` and `next_step === "payment"`: renders `InitialPaymentPanel`, which
  wraps `PaymentStep` and shows the success state plus the LINE invite after payment.

Rows whose `payment_type` is `installment` (legacy data) are only labelled as installment here;
there is no installment panel any more.

### `app/admin/page.tsx` — Admin Dashboard

Behind the shared-password session (`lib/admin-auth.ts`). Loads the latest 200 registrations, splits
them by `next_step` into payment rows and inquiries, and for payment rows also reads
`installment_plans`/`installments` so legacy installment registrants keep showing their history.
Status badges come from `lib/admin/status.ts`.

---

## 7. Security Layers

```
Request
  ├─[1] Rate Limiting ─────────── per-route Upstash limiter (no-op in dev)
  ├─[2] Honeypot ──────────────── silently reject bots on /api/register
  ├─[3] Zod Validation ────────── reject malformed input, coerce types
  ├─[4] Turnstile (CAPTCHA) ───── verify human interaction on registration
  ├─[5] Duplicate-email Check ─── one registration per email
  ├─[6] Server-side pricing ───── client sends scheme only; amount comes from PROGRAM_FEES
  ├─[7] htmlEscape() ──────────── prevent XSS in confirmation emails
  ├─[8] HMAC webhook signature ── x-timestamp + x-signature, 5-minute window, constant-time compare
  └─[9] Version guard + dedupe ── payment_version and processed_payment_events make events idempotent
```

Row Level Security is optional defense-in-depth only — every DB call goes through
`lib/supabase.ts`'s service-role client, server-side, which bypasses RLS entirely regardless of
whether it's enabled.

The access token pattern used throughout (`/my?token=`, checkout requests) is a server-generated,
unique-indexed UUID — the only identity the browser ever holds for its registration. A wrong token
looks identical to "not found," so there's nothing to enumerate.

---

## 8. Full User Flow

```
1. User visits "/" → proxy.ts redirects to "/en" or "/ja" (cookie or default)

2. User fills the 4-step register wizard at /[lang]/register
   Step 4 renders Turnstile; on submit → POST /api/register
     rate limit → honeypot → Zod → per-email limit → [parallel] Turnstile + duplicate check
     → INSERT registrations row → confirmation email (background, via after())
   → thank-you screen shown regardless of nextStep

3. Email contains a link to /[lang]/my?token=<accessToken>
   If nextStep was "payment": /my renders InitialPaymentPanel
     → POST /api/payment/checkout (payment-service creates the order + Components SDK key)
     → embedded card form (iframe) renders inline, no redirect
     → user submits card → Xendit fires "session-complete" client-side
     → client polls GET /api/payment/order until the status is COMPLETED/ACTIVE

4. Xendit notifies payment-service; payment-service signs an event and calls
   POST /api/payments/webhook (this is the real source of truth)
     → verify signature → find registration by payment_order_id → version-guarded UPDATE
       (status = "paid", paid_at) → dedupe insert → payment-received email

5. User can revisit /[lang]/my?token=<accessToken> any time to check status —
   no login required, the token IS the credential. Paid users see the thank-you note and
   the LINE group invite.
```

---

## 9. Third-Party Configuration (Step by Step)

### Supabase — Database

1. [supabase.com](https://supabase.com) → New Project → region **Northeast Asia (Tokyo)**
2. Project Settings → API → copy **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`) and **service_role**
   key (`SUPABASE_SERVICE_ROLE_KEY`) — never expose the service_role key to the browser
3. SQL Editor → run the migration from **`../architecture/database.md`** (same SQL as `payment-testing.md`, step 1)

### payment-service — Payments

Xendit is configured inside payment-service, not in this app: there is no Xendit key or Xendit
webhook token here. This app needs three values:

1. Run `npm run app:create` in the payment-service repo to register Talenco as an app, with this app's
   `/api/payments/webhook` URL as the webhook URL. It prints the app key and the webhook secret.
2. Set `PAYMENT_SERVICE_URL`, `PAYMENT_APP_KEY` and `PAYMENT_WEBHOOK_SECRET` from that output.
3. In payment-service's Xendit setup, confirm the **CARDS** channel is enabled.
4. Test card numbers and the full end-to-end checklist: `payment-testing.md`

### Resend — Email

1. [resend.com](https://resend.com) → sign up
2. Domains → Add Domain → add the SPF/DKIM/DMARC records it shows you → verify
3. API Keys → Create → `RESEND_API_KEY`; use the verified address for `RESEND_FROM_EMAIL`
4. Dev shortcut with no domain: `RESEND_FROM_EMAIL=onboarding@resend.dev` (only sends to your own
   Resend signup address)

### Upstash — Redis (rate limiting + admin sessions)

1. [console.upstash.com](https://console.upstash.com) → Create Database → Regional, Tokyo
2. REST API tab → copy `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (the read-write token)
3. Not needed for local dev at all — `lib/ratelimit.ts` no-ops when `NODE_ENV=development`

### Cloudflare Turnstile — CAPTCHA

1. [dash.cloudflare.com](https://dash.cloudflare.com) → Turnstile → Add Site → Managed mode
2. Copy **Site Key** (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, public) and **Secret Key**
   (`TURNSTILE_SECRET_KEY`, server-only)
3. `localhost`/`127.0.0.1` in non-production automatically use Cloudflare's dummy always-pass test
   key/secret (`lib/constants/turnstile.ts`) — no dashboard config needed for local dev

---

## 10. Environment Variables Reference

See **`../ENVIRONMENT.md`** for the authoritative table (sensitivity, where to get each one,
and symptom → cause → fix). `.env.example` lists every variable the code reads. Quick copy for
`.env` (placeholders only):

```env
NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=

PAYMENT_SERVICE_URL=http://127.0.0.1:4000
PAYMENT_APP_KEY=pk_talenco_xxxx
PAYMENT_WEBHOOK_SECRET=whsec_xxxx

RESEND_API_KEY=re_xxxx
RESEND_FROM_EMAIL=noreply@example.com
OPS_ALERT_EMAIL=

UPSTASH_REDIS_REST_URL=https://xxxx.upstash.io
UPSTASH_REDIS_REST_TOKEN=

TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
NEXT_PUBLIC_TURNSTILE_SITE_KEY=

ADMIN_PASSWORD=

NEXT_PUBLIC_APP_URL=http://127.0.0.1:3000
DEV_ALLOWED_ORIGIN=
```

`NEXT_PUBLIC_` prefix = shipped to the browser bundle. No prefix = server-only. Never add the
prefix to anything secret.

---

## 11. Deployment

The site currently runs on **Netlify**, and a Docker image (Node 24, Next.js standalone) plus
`docker-compose.yml` are available for a server. Full launch checklist, in order (pricing sign-off,
per-service production setup, env var scoping, smoke test): **`netlify-deployment.md`**. Docker
build, run and rollback: **`../DEPLOYMENT.md`**. Netlify-specific env var quirks (secrets-scanner false
positives on `NEXT_PUBLIC_*` vars, per-context scoping): **`../ENVIRONMENT.md`**.
