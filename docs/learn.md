# TalenCo — Full Project Learning Guide

> **Update 2026-11-22:** new payments go through payment-service (`lib/payment-service.ts`,
> `app/api/payment/checkout`, `app/api/payment/order`, `app/api/payments/webhook`). The routes
> `/api/payment/session`, `/api/payment/installment-session`, `/api/payment/status` and
> `/api/payment/installment-run-schedule` and the `INSTALLMENT_CRON_SECRET` variable were removed.
> Sections below that mention them describe the old direct-Xendit flow and are kept for history.

> A complete reference for understanding Next.js 16, this project's real architecture, data flow,
> security, and third-party configuration. Every example below is traced to an actual file in this
> repo — if you find one that isn't, the code has moved and this doc needs a fix.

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

They run **server-side only** — safe to touch secrets, the Supabase service-role key, Xendit's
secret key, etc.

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
talenco/
├── app/
│   ├── [lang]/                       # Every page lives under a locale segment
│   │   ├── layout.tsx                # Loads the dictionary, sets <html lang>, JSON-LD, fonts
│   │   ├── page.tsx                  # Landing page
│   │   ├── course/page.tsx           # Program curriculum
│   │   ├── register/page.tsx         # 4-step registration wizard
│   │   ├── my/page.tsx               # Token-based status page + payment entry point
│   │   └── (legal)/{privacy,terms}/page.tsx
│   │
│   ├── api/                          # NOT locale-prefixed
│   │   ├── register/route.ts         # POST /api/register
│   │   └── payment/
│   │       ├── session/route.ts               # POST — full-payment session
│   │       ├── installment-session/route.ts   # POST — installment 1 (saves a card token)
│   │       ├── installment-charge-now/route.ts# POST — "pay next"/"pay all remaining"
│   │       ├── installment-run-schedule/route.ts # GET — daily auto-charge, secret-protected
│   │       ├── installment-status/route.ts    # GET  — polled installment progress
│   │       ├── webhook/route.ts               # POST — Xendit calls this
│   │       └── status/route.ts                # GET  — polled by the client
│   │
│   ├── global-not-found.tsx
│   ├── globals.css
│   ├── robots.ts / sitemap.ts
│
├── components/
│   ├── course/      Curriculum + scheme content (CourseSchemes.tsx has the JPY sticker prices)
│   ├── layout/       Navbar, Footer, LangToggle, MobileDrawer
│   ├── payment/       PaymentStep, InitialPaymentPanel, InstallmentPaymentPanel, PaymentSuccessBadge,
│   │                  useXenditCardSession.ts (shared hook), pollPaymentStatus.ts
│   ├── register/      RegisterForm, RegisterSidebar
│   ├── sections/      Landing page sections
│   ├── ui/            Button, Reveal, FadeUp, SectionHeading, ...
│   └── docs/          DocHero/DocLayout/DocSidebar — shared shell for course + /my pages
│
├── lib/
│   ├── constants/     Static content, nav links, and PROGRAM_FEES pricing logic (payment.ts)
│   ├── i18n/
│   │   ├── locales.ts          LOCALES, DEFAULT_LOCALE, LOCALE_COOKIE, isLocale()
│   │   ├── dictionary.ts       Dictionary TypeScript type
│   │   ├── get-dictionary.ts   Loads the right dictionary module for a locale
│   │   └── dictionaries/{en,ja}.ts   The actual translated strings
│   ├── env.ts          Server-only env var validation (throws at import time)
│   ├── supabase.ts     Supabase client (service-role key)
│   ├── xendit.ts        createCardPaymentSession() — Xendit Sessions API
│   ├── ratelimit.ts     Upstash rate limiters (no-op in dev — see below)
│   ├── resend.ts        Resend email client
│   ├── logger.ts         Structured JSON logger
│   ├── request.ts        getClientIp() / getClientIpFromHeaders()
│   └── html.ts            htmlEscape() — XSS prevention for emails
│
├── hooks/            useMobile.ts, useScrolled.ts
├── proxy.ts          Locale routing (see section 4) — this project has NO middleware.ts
├── next.config.ts
└── package.json
```

There is no `orders` table, no `installment_schedules` table, no `/checkout` page, and no
`/api/xendit-webhook` route in this codebase — those belonged to an earlier, different design that
was never built. Everything is driven off one `registrations` row per applicant (schema in
`testing-payment.md`).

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
  "XENDIT_SECRET_KEY",
  "XENDIT_WEBHOOK_TOKEN",
] as const;

for (const key of [...REQUIRED_SERVER, ...REQUIRED_PUBLIC]) {
  if (!process.env[key])
    throw new Error(`Missing required environment variable: ${key}`);
}

export const env = {
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY! /* ... */,
};
```

`import "server-only"` is a real npm package whose module body throws if it's ever pulled into a
client bundle — a compile-time guard against accidentally shipping secrets to the browser.

**Why `!` at the end?** TypeScript can't see the loop above proved the key exists — `!` tells it
"trust me." Safe here specifically because the loop already ran.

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

export const registerLimiter = make(
  () =>
    new Ratelimit({
      redis: redis!,
      limiter: Ratelimit.slidingWindow(5, "1 h"),
      prefix: "rl:register",
    }),
);
```

**This means local dev never touches Upstash at all** — every `.limit()` call just returns
`{ success: true }` immediately when `NODE_ENV=development`. You don't need an Upstash account to
run this project locally.

Five limiters exist: `registerLimiter` (5/hr/IP), `emailRegisterLimiter` (1/24hr/email),
`checkoutLimiter` (3/hr/IP, full-payment session), `installmentCheckoutLimiter` (3/hr/IP,
installment session + pay-early), `statusLimiter` (30/hr/IP, `/my` + `/api/payment/status`).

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

### `lib/xendit.ts` — Xendit Sessions API Client

```ts
export async function createCardPaymentSession(params: CreateSessionParams): Promise<XenditSessionResult> {
  const res = await fetch("https://api.xendit.co/sessions", {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${env.xenditSecretKey}:`).toString("base64")}` },
    body: JSON.stringify({
      reference_id: params.referenceId,
      session_type: "PAY",
      mode: "COMPONENTS",              // embedded card form, not a hosted redirect page
      allowed_payment_channels: ["CARDS"],
      components_configuration: { origins: params.origins },  // key is origin-locked
      ...
    }),
  });
  ...
}
```

This is the **Sessions API**, not the older Invoice API — the card form renders in an iframe on
your own page (`components_sdk_key` mounts it client-side via `xendit-components-web`), there's no
redirect to a Xendit-hosted checkout page.

---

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

### `POST /api/payment/session`

Identifies the registration by `accessToken` alone, **atomically claims** a "no active session"
slot with a single conditional `UPDATE` before ever calling Xendit, creates the session, persists
the session id + expected amount. The installment routes (`installment-session/route.ts` and
friends) follow a related but distinct claim pattern — see "Installment plan" in `payment.md`.

```ts
// The atomic claim — a plain read-then-write would let two concurrent requests both pass
// a check and each create a live Xendit session (the classic TOCTOU race).
const { data: claimed } = await supabase
  .from("registrations")
  .update({
    xendit_session_id: "__claiming__",
    xendit_session_expires_at: claimExpiresAt,
  })
  .eq("id", reg.id)
  .neq("status", "paid")
  .or(
    `xendit_session_id.is.null,xendit_session_expires_at.lt.${new Date().toISOString()}`,
  )
  .select("id")
  .maybeSingle();

if (!claimed) return Response.json({ error: "..." }, { status: 409 }); // someone else already claimed it
```

Postgres only lets one concurrent `UPDATE`'s `WHERE` clause actually match a row — so only one
request can ever win the claim, with zero Xendit calls made by the loser. The 5-minute
`expires_at` on the sentinel means a failed Xendit call after claiming doesn't leave the row stuck
— a later retry can reclaim the slot once it expires.

**Amount is never client-supplied** — the client sends `scheme` only, the server looks up the
full price via `resolveAmount()` in `lib/constants/payment.ts`.

### `POST /api/payment/webhook`

Xendit calls this when a payment session completes. It's the **sole authority** for marking a
registration paid.

```ts
function tokenValid(header: string | null): boolean {
  if (!header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(env.xenditWebhookToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b); // constant-time compare — a naive === leaks timing info an attacker can exploit
}
```

**Why `timingSafeEqual` instead of `===`?** Regular comparison stops at the first mismatched
character — an attacker measuring response time can guess the token one character at a time.
`timingSafeEqual` always takes the same time regardless of where (or whether) the strings differ.

```ts
const { data: reg } = await supabase
  .from("registrations")
  .select(selectCols)
  .eq("xendit_session_id", paymentSessionId)
  .maybeSingle();
```

**The mutation itself does the amount cross-check — not a separate read-then-write:**

```ts
const { data: updated } = await supabase
  .from("registrations")
  .update({
    status: "paid",
    paid_at: new Date().toISOString(),
    xendit_payment_id: paymentId,
  })
  .eq("xendit_session_id", paymentSessionId)
  .eq("expected_amount", amount)
  .eq("expected_currency", currency)
  .neq("status", "paid")
  .select("id, email, full_name")
  .maybeSingle();
```

If zero rows update, a **separate read-only query** figures out why (not found / already paid /
amount mismatch) purely to pick the right HTTP response — it never gates the mutation. Xendit
retries webhooks up to 6x if it doesn't get a 2xx back; because the update's `WHERE` clause already
excludes already-paid rows, a retry landing on an already-processed payment is a safe no-op, not a
double-charge or duplicate email.

### `GET /api/payment/status`

Tiny read-only lookup by `accessToken`, rate-limited. Polled by the client (`pollPaymentStatus.ts`)
after Xendit's `session-complete` browser event fires — that event only means the _card_ was
authorized, not that the webhook has actually reached this server and updated the database. The UI
waits for the poll to confirm before declaring success.

---

## 6. Pages & Components

### `components/payment/useXenditCardSession.ts` — Shared Payment Hook

`PaymentStep` uses this hook for full payment (the installment flow uses its own redirect-based
flow instead — see "Installment plan" in `payment.md`):

```
start(createSession) → POST the session-create endpoint → mount xendit-components-web
  → listen for: init (render the card form), submission-ready/not-ready,
    session-complete (→ confirmPaid() poll, then onPaid()), session-expired-or-canceled, fatal-error

pay() → components.submit()   // triggers the card charge
```

If `CARDS` isn't an active channel on the business account, `handleInit` falls back to
`components.createChannelPickerComponent()` (full channel picker) instead of a hard error — a
merchant-side configuration gap doesn't block payment entirely.

### `components/register/RegisterForm.tsx` — 4-Step Wizard

Client Component (`"use client"`) — uses `useState` for form data/step/errors, `useRef` for the
Turnstile token (no need to re-render the whole form every time a CAPTCHA token arrives), and
renders the Cloudflare Turnstile widget explicitly once the user reaches the final step.

On submit, `nextStep: "payment"` vs `"info"` decides what the confirmation email says — but either
way `RegisterForm` itself always finishes by showing a thank-you screen; the actual payment step
happens later, from the `/[lang]/my?token=` link in that email (see `InitialPaymentPanel`), not
inline in the wizard. A full-page 3DS redirect landing back on `/register` would show a blank form
with no memory of what just happened — `/my` re-derives the true status from the database via the
token regardless of how the user got there.

### `app/[lang]/my/page.tsx` — Status Page

Server Component. Looks up the registration by `?token=`, then conditionally renders:

- `InitialPaymentPanel` — when `!isPaid && next_step === "payment"`
- `InstallmentPaymentPanel` — when `isPaid && payment_type === "installment"`

`/my` itself just decides which one (if either) to show, based on the row it already fetched.

---

## 7. Security Layers

```
Request
  ├─[1] Rate Limiting ─────────── per-route Upstash limiter (no-op in dev)
  ├─[2] Honeypot ──────────────── silently reject bots on /api/register
  ├─[3] Zod Validation ────────── reject malformed input, coerce types
  ├─[4] Turnstile (CAPTCHA) ───── verify human interaction on registration
  ├─[5] Duplicate-email Check ─── one registration per email
  ├─[6] Atomic session claim ──── no double-session race on payment creation
  ├─[7] htmlEscape() ──────────── prevent XSS in confirmation emails
  ├─[8] timingSafeEqual ────────── prevent timing attacks on the webhook token
  └─[9] Amount cross-check ────── the webhook mutation itself enforces expected amount/currency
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
     → POST /api/payment/session (atomic claim → Xendit session created)
     → embedded card form (iframe) renders inline, no redirect
     → user submits card → Xendit fires "session-complete" client-side
     → client polls /api/payment/status until status flips to "paid"

4. Xendit also calls POST /api/payment/webhook server-side (this is the real source of truth)
     → verify token → find registration by xendit_session_id → atomic UPDATE with
       amount/currency cross-check → status = "paid" → confirmation email

5. If payment_type was "installment": /my instead shows InstallmentPaymentPanel — a fixed
   4x saved-card plan on Xendit's Payments API (a different surface than the Sessions API
   used above). See "Installment plan" in payment.md for the full flow.

6. User can revisit /[lang]/my?token=<accessToken> any time to check status —
   no login required, the token IS the credential.
```

---

## 9. Third-Party Configuration (Step by Step)

### Supabase — Database

1. [supabase.com](https://supabase.com) → New Project → region **Northeast Asia (Tokyo)**
2. Project Settings → API → copy **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`) and **service_role**
   key (`SUPABASE_SERVICE_ROLE_KEY`) — never expose the service_role key to the browser
3. SQL Editor → run the full migration from **`testing-payment.md`, step 1**

### Xendit — Payment Gateway

1. [dashboard.xendit.co](https://dashboard.xendit.co) → sign up → starts in Test Mode
2. Settings → API Keys → Generate → scope **Money-in → Write** → copy (`XENDIT_SECRET_KEY`)
3. Settings → Callbacks → register `https://pay.herdento.com/webhooks/xendit` (payment-service, not Talenco), set a **Callback
   Verification Token** (`XENDIT_WEBHOOK_TOKEN`, same value both places)
4. Confirm the **CARDS** channel is enabled
5. Test card numbers and the full end-to-end checklist: `testing-payment.md`

### Resend — Email

1. [resend.com](https://resend.com) → sign up
2. Domains → Add Domain → add the SPF/DKIM/DMARC records it shows you → verify
3. API Keys → Create → `RESEND_API_KEY`; use the verified address for `RESEND_FROM_EMAIL`
4. Dev shortcut with no domain: `RESEND_FROM_EMAIL=onboarding@resend.dev` (only sends to your own
   Resend signup address)

### Upstash — Redis (rate limiting)

1. [console.upstash.com](https://console.upstash.com) → Create Database → Regional, Tokyo
2. REST API tab → copy `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`
3. Not needed for local dev at all — `lib/ratelimit.ts` no-ops when `NODE_ENV=development`

### Cloudflare Turnstile — CAPTCHA

1. [dash.cloudflare.com](https://dash.cloudflare.com) → Turnstile → Add Site → Managed mode
2. Copy **Site Key** (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, public) and **Secret Key**
   (`TURNSTILE_SECRET_KEY`, server-only)
3. `localhost`/`127.0.0.1` in non-production automatically use Cloudflare's dummy always-pass test
   key/secret (`lib/constants/turnstile.ts`) — no dashboard config needed for local dev

---

## 10. Environment Variables Reference

See **`env-troubleshooting.md`** for the authoritative table (sensitivity, where to get each one,
and symptom → cause → fix). Quick copy for `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJhbGci...

XENDIT_SECRET_KEY=xnd_development_xxxxxxxxxxxxxxxxxxxx
XENDIT_WEBHOOK_TOKEN=your-random-webhook-secret

RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxx
RESEND_FROM_EMAIL=onboarding@resend.dev

UPSTASH_REDIS_REST_URL=https://xxxx.upstash.io
UPSTASH_REDIS_REST_TOKEN=AXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA

NEXT_PUBLIC_APP_URL=http://localhost:3000
```

`NEXT_PUBLIC_` prefix = shipped to the browser bundle. No prefix = server-only. Never add the
prefix to anything secret.

---

## 11. Deployment

This project deploys to **Netlify**, not Vercel — there's no `vercel.json`/cron config to maintain.
Full launch checklist, in order (pricing sign-off, per-service production setup, env var scoping,
smoke test): **`deployment-netlify.md`**. Netlify-specific env var quirks (secrets-scanner false positives
on `NEXT_PUBLIC_*` vars, per-context scoping): **`env-troubleshooting.md`**.
