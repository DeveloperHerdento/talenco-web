# Deployment on Netlify — step by step (current hosting)

Docker/VPS deployment: see `DEPLOYMENT.md`. Steps 1–7 below (Supabase, Resend, Upstash, Turnstile,
Xendit, `NEXT_PUBLIC_APP_URL`) apply to both.

Follow in order. Each step depends on the one before it. Background/reference docs:
`README.md` (base app), `payment.md` (Xendit architecture), `testing-payment.md` (test-mode
checklist), `env-troubleshooting.md` (symptom → cause → fix for everything below).

## 1. Confirm the business decisions that still need sign-off

Do this **before** anything else — deploying with these wrong means charging real cards the
wrong amount.

- [x] Pricing is resolved: `lib/constants/payment.ts` → `PROGRAM_FEES` charges in **IDR**, computed
      from the approved JPY sticker price at the business-provided rate (¥1 = Rp112.99). The site
      still displays JPY; charging happens in IDR (Xendit Sessions don't support JPY directly).
- [ ] Real `INSTALLMENT_PAYMENT_DEADLINE` (`lib/constants/payment.ts`) — business-set per cohort,
      confirm before each program run.

If the approved JPY price or conversion rate ever changes, update `PROGRAM_FEES` in
`lib/constants/payment.ts` — it's the single source of truth for both currencies.

## 2. Production Supabase project

- [ ] Create (or confirm) the Supabase project you'll use for production — a **different**
      project from whatever you've been testing against, unless you're deliberately reusing it.
- [ ] Run the full combined migration from `testing-payment.md` steps 1 and 1b against it: base
      `registrations` table + Xendit columns + `locale` + the installment plan tables. A fresh
      prod project has none of this.
- [ ] Copy `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from that project's
      Settings → API page.

## 3. Production Resend domain

- [ ] Verify your real sending domain in the Resend dashboard (Domains → Add Domain) — don't ship
      with `onboarding@resend.dev`, that's Resend's sandbox address.
- [ ] Set `RESEND_FROM_EMAIL` to a verified address on that domain.
- [ ] Generate a fresh `RESEND_API_KEY` for production (don't reuse a dev/test key).

## 4. Production Upstash Redis

- [ ] Create (or confirm) a production Upstash Redis database.
- [ ] Copy `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`.

## 5. Production Cloudflare Turnstile

- [ ] Cloudflare dashboard → Turnstile → create a site (or use an existing one) for your real
      production domain.
- [ ] Add your **production domain** to its allowed-domains list.
- [ ] Copy `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.

## 6. Production Xendit — switch to Live Mode

This is the one that actually moves money — go slowly.

- [ ] In the Xendit dashboard, switch out of Test Mode.
- [ ] Confirm your business account is approved for live transactions and the **CARDS channel is
      enabled in live mode** — this can require KYC/business verification on Xendit's side; check
      this _before_ assuming the integration is ready, not after launch.
- [ ] Generate a new **production** API key: Settings → API Keys → Generate API key. Same scope
      as before — **Money-in → Write**, everything else **None**. This key starts
      `xnd_production_...`.
- [ ] Xendit webhooks go to payment-service (`https://pay.herdento.com/webhooks/xendit`), not to Talenco. Talenco receives payment-service events at `/api/payments/webhook` (plural, set by `create-app --webhook-url`).
- [ ] Set a **new** Callback Verification Token (don't reuse the ngrok/test one) —
      `openssl rand -hex 32` works. This becomes `XENDIT_WEBHOOK_TOKEN`.

## 7. Set `NEXT_PUBLIC_APP_URL`

Your real production domain, e.g. `https://talenco.example.com`. This feeds directly into
Xendit's `success_return_url`/`cancel_return_url`/`origins` and every `/my?token=` link in emails
— get it right before testing payments, or redirects and email links point at the wrong place.

## 8. Set every env var in Netlify

Netlify doesn't read your local `.env`/`.env.local` — nothing deploys with those. Site
configuration → Environment variables:

- [ ] Add all vars from `env-troubleshooting.md`'s table (the "Import from a .env file" button
      can bulk-add if you paste a `.env`-formatted block — just make sure it's your **production**
      values, not local test ones).
- [ ] Check each variable's **deploy-context scope** — set to all contexts you need
      (Production, and Deploy previews/Branch deploys if you want PR builds to succeed too). This
      was the exact cause of an earlier failed PR-preview build in this project.
- [ ] Add `SECRETS_SCAN_OMIT_KEYS` = `NEXT_PUBLIC_APP_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY,NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_TURNSTILE_SITE_KEY,RESEND_FROM_EMAIL`
      — without this, Netlify's secrets scanner false-positives on the `NEXT_PUBLIC_*` vars (which
      are _supposed_ to be in the client bundle) and fails the build. See
      `env-troubleshooting.md` for why this list is safe and the real secrets are deliberately
      left out of it.

## 9. Trigger a deploy and confirm it's green

- [ ] Push to the branch Netlify builds from, or trigger a manual deploy.
- [ ] Watch the build log. If it fails, `env-troubleshooting.md`'s "Symptom → cause → fix" table
      covers every failure mode this project has actually hit.
- [ ] Confirm the site loads at your real domain once deployed.

## 10. Smoke-test the whole flow, for real, on production infrastructure

Don't skip this because test mode worked — production is a different Supabase project, different
Resend domain, different Xendit mode, different webhook URL. Any of those can be misconfigured
independently.

- [ ] Walk the register wizard on the live domain, choose "payment," submit.
- [ ] Confirm the registration confirmation email arrives (from your verified domain, not
      sandbox) and its `/my?token=` link works.
- [ ] Pay with a **real card, a small real amount** (not a test card — you're in live mode now).
      Confirm the webhook lands, `registrations.status` flips to `paid` in the production
      Supabase table, and the payment confirmation email arrives.
- [ ] If you tested the installment path: confirm `/my?token=` shows the installment progress
      panel, pay the next installment, confirm that webhook and email too.
- [ ] Check the Xendit dashboard (live mode) shows the transaction as settled.

## 11. Optional hardening (not a launch blocker, but worth knowing)

- No CSP/security headers are currently active — `README.md` describes middleware that doesn't
  actually exist in this codebase (only `backup/middleware.ts`, unused). The real `proxy.ts` only
  handles locale routing. Worth a follow-up pass for a payment-handling app.
- No error monitoring (Sentry etc.) — currently just structured JSON logs via `lib/logger.ts`,
  visible in Netlify's function logs.
- No refund flow, no webhook-retry/reconciliation cron — see `payment.md` → "Known gaps" for the
  full list of what's deliberately out of scope for this MVP.

## After launch

- Rotate any key that was ever pasted somewhere it shouldn't have been (chat, screenshots,
  tickets) — see `env-troubleshooting.md`'s checklist item 5.
- Keep test-mode Xendit keys and production keys clearly separate — never let a `xnd_development_...`
  key end up in the production env vars by copy-paste habit.
