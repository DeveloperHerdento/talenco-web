# Deployment on Netlify — step by step (current hosting)

Docker/VPS deployment: see [`../DEPLOYMENT.md`](../DEPLOYMENT.md). Steps 1–7 below (Supabase, Resend,
Upstash, Turnstile, payment-service, `NEXT_PUBLIC_APP_URL`) apply to both.

Follow in order. Each step depends on the one before it. Background/reference docs:
`README.md` (base app), `../architecture/payment-flow.md` (payment architecture), `payment-testing.md` (test-mode
checklist), `../ENVIRONMENT.md` (symptom → cause → fix for everything below).

The app needs **Node 24** (`.nvmrc`, `engines` in `package.json`). Make sure the Netlify build uses
it. <!-- VERIFY: how the Netlify site pins its Node version (no netlify.toml in the repo) -->

## 1. Confirm the business decisions that still need sign-off

Do this **before** anything else — deploying with these wrong means charging real cards the
wrong amount.

- [x] Pricing is resolved: `lib/constants/payment.ts` → `PROGRAM_FEES` charges in **IDR**, computed
      from the approved JPY sticker price at the business-provided rate (¥1 = Rp112.99). The site
      still displays JPY; charging happens in IDR. Checkout is full payment only.

If the approved JPY price or conversion rate ever changes, update `PROGRAM_FEES` in
`lib/constants/payment.ts` — it's the single source of truth for both currencies.

## 2. Production Supabase project

- [ ] Create (or confirm) the Supabase project you'll use for production — a **different**
      project from whatever you've been testing against, unless you're deliberately reusing it.
- [ ] Run the migration from `../architecture/database.md` §2 (or `payment-testing.md` steps 1, 1b, 1c)
      against it: `registrations` with the payment columns, `processed_payment_events`, and the two
      legacy installment tables that `/admin` still reads. A fresh prod project has none of this.
- [ ] Copy `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from that project's
      Settings → API page.

## 3. Production Resend domain

- [ ] Verify your real sending domain in the Resend dashboard (Domains → Add Domain) — don't ship
      with `onboarding@resend.dev`, that's Resend's sandbox address.
- [ ] Set `RESEND_FROM_EMAIL` to a verified address on that domain.
- [ ] Generate a fresh `RESEND_API_KEY` for production (don't reuse a dev/test key).

## 4. Production Upstash Redis

- [ ] Create (or confirm) a production Upstash Redis database.
- [ ] Copy `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (the read-write token).

## 5. Production Cloudflare Turnstile

- [ ] Cloudflare dashboard → Turnstile → create a site (or use an existing one) for your real
      production domain.
- [ ] Add your **production domain** to its allowed-domains list.
- [ ] Copy `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.

## 6. Production payment-service

Talenco holds no Xendit key. Xendit (live mode, CARDS channel enabled, business approval) is
configured in payment-service; Xendit webhooks go to payment-service, not to Talenco.

- [ ] Confirm the production payment-service instance is on Xendit **live mode** with the CARDS
      channel enabled — this can need KYC/business verification on Xendit's side; check it _before_
      launch.
- [ ] Register the production Talenco app in payment-service (`npm run app:create` in that repo) with
      the webhook URL `https://<production-domain>/api/payments/webhook` (plural).
- [ ] Copy the printed values into `PAYMENT_SERVICE_URL`, `PAYMENT_APP_KEY` and
      `PAYMENT_WEBHOOK_SECRET`. Use new values for production; don't reuse test ones.

## 7. Set `NEXT_PUBLIC_APP_URL`

Your real production domain, e.g. `https://talenco.example.com`. It feeds the payment return URL and
every `/my?token=` link in emails — get it right before testing payments, or redirects and email
links point at the wrong place.

## 8. Set every env var in Netlify

Netlify doesn't read your local `.env` — nothing deploys with it. Site configuration → Environment
variables:

- [ ] Add every variable from `.env.example` (required ones are enforced by `lib/env.ts`: Supabase,
      Resend, Upstash, Turnstile secret, `ADMIN_PASSWORD`, `PAYMENT_*`, `NEXT_PUBLIC_APP_URL`).
      Optional: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (needed for the real widget), `OPS_ALERT_EMAIL`.
      The "Import from a .env file" button can bulk-add a `.env`-formatted block — make sure it's your
      **production** values, not local test ones.
- [ ] Check each variable's **deploy-context scope** — set to all contexts you need
      (Production, and Deploy previews/Branch deploys if you want PR builds to succeed too). This
      was the exact cause of an earlier failed PR-preview build in this project.
- [ ] Add `SECRETS_SCAN_OMIT_KEYS` = `NEXT_PUBLIC_APP_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY,NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_TURNSTILE_SITE_KEY,RESEND_FROM_EMAIL`
      — without this, Netlify's secrets scanner false-positives on the `NEXT_PUBLIC_*` vars (which
      are _supposed_ to be in the client bundle) and fails the build. See
      `../ENVIRONMENT.md` for why this list is safe and the real secrets are deliberately
      left out of it.

## 9. Trigger a deploy and confirm it's green

- [ ] Push to the branch Netlify builds from, or trigger a manual deploy.
- [ ] Watch the build log. If it fails, `../ENVIRONMENT.md`'s "Symptom → cause → fix" table
      covers every failure mode this project has actually hit.
- [ ] Confirm the site loads at your real domain once deployed.

## 10. Smoke-test the whole flow, for real, on production infrastructure

Don't skip this because test mode worked — production is a different Supabase project, different
Resend domain, different payment-service/Xendit mode, different webhook URL. Any of those can be
misconfigured independently.

- [ ] Walk the register wizard on the live domain, choose "payment," submit.
- [ ] Confirm the registration confirmation email arrives (from your verified domain, not
      sandbox) and its `/my?token=` link works.
- [ ] Pay with a **real card, a small real amount** (not a test card — you're in live mode now).
      Confirm the webhook lands, `registrations.status` flips to `paid` in the production
      Supabase table, the payment-received email arrives, and `/my?token=` shows the thank-you note
      and the LINE group invite.
- [ ] Check the Xendit dashboard (live mode) shows the transaction as settled.
- [ ] Open `/admin`, log in, and confirm the registration shows as paid.

## 11. Optional hardening (not a launch blocker, but worth knowing)

- No CSP/security headers are configured (`next.config.ts` sets none). The real `proxy.ts` only
  handles locale routing. Worth a follow-up pass for a payment-handling app.
- No error monitoring (Sentry etc.) — currently just structured JSON logs via `lib/logger.ts`,
  visible in Netlify's function logs.
- No refund flow and no webhook reconciliation job — see `../architecture/payment-flow.md` → "Known gaps".

## After launch

- Rotate any key that was ever pasted somewhere it shouldn't have been (chat, screenshots,
  tickets) — see `../ENVIRONMENT.md`'s checklist item 5.
- Keep test and production values clearly separate — never let a test `PAYMENT_APP_KEY` or webhook
  secret end up in the production env vars by copy-paste habit.
