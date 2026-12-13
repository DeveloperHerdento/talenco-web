# Environment variables — reference & troubleshooting

The full required list is defined in `lib/env.ts` (`REQUIRED_SERVER` + `REQUIRED_PUBLIC`) — that
file is the source of truth, not this doc. This doc explains what each var is for, where to get
it, and maps the specific failures we've actually hit to their fix.

## The full list

| Variable                         | Required?                                                              | Sensitive?                                 | Where to get / regenerate                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUPABASE_SERVICE_ROLE_KEY`      | Yes                                                                    | **High** — full DB access, bypasses RLS    | Supabase dashboard → Settings → API                                                                                                                    |
| `RESEND_API_KEY`                 | Yes                                                                    | **High** — can send email as your domain   | Resend dashboard → API Keys                                                                                                                            |
| `RESEND_FROM_EMAIL`              | Yes                                                                    | No — it's your public contact email anyway | Whatever verified-domain address you send from                                                                                                         |
| `UPSTASH_REDIS_REST_URL`         | Yes                                                                    | Medium                                     | Upstash dashboard → your DB                                                                                                                            |
| `UPSTASH_REDIS_REST_TOKEN`       | Yes                                                                    | **High** — read/write access to the DB     | Upstash dashboard → your DB → reset REST token                                                                                                         |
| `TURNSTILE_SECRET_KEY`           | Yes                                                                    | Medium                                     | Cloudflare dashboard → Turnstile → your site                                                                                                           |
| `XENDIT_SECRET_KEY`              | Yes                                                                    | **High** — can create real charges         | Xendit dashboard → Settings → API Keys → Generate API key (Money-in → Write, everything else None)                                                     |
| `PEEKA_FORWARD_SECRET`           | Yes                                                                    | Medium — you invent this yourself          | Any random string (`openssl rand -hex 32`); Xendit's webhook is registered on peekainsight.com, which relays it to us HMAC-signed with this same value |
| `NEXT_PUBLIC_SUPABASE_URL`       | Yes                                                                    | No — meant to be public                    | Supabase dashboard → Settings → API                                                                                                                    |
| `NEXT_PUBLIC_APP_URL`            | Yes                                                                    | No — it's your own domain                  | Your deployed domain, or the ngrok URL while testing locally                                                                                           |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Not enforced by `lib/env.ts`, but needed for the real widget to render | No — meant to be public                    | Cloudflare dashboard → Turnstile → your site                                                                                                           |

**Not used anywhere in the codebase** — safe to leave out entirely:

- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (leftover from initial Supabase scaffolding, nothing reads it)
- `SITE_URL` (not read by `lib/env.ts` — `NEXT_PUBLIC_APP_URL` is the one that's actually used)

## Symptom → cause → fix

### Build fails with `Error: Missing required environment variable: X`

The exact error names the missing var. `lib/env.ts` throws at **module-import time**, and every
API route imports it transitively — so this fails the _entire build_, not just the one feature,
and it happens during Next's "Collecting page data" step, before any code actually runs.

- **Locally**: the var is missing/blank in `.env` and/or `.env.local`. Check both — `.env.local`
  takes priority over `.env` if both exist, so if you have two files, be sure you're editing the
  one that's actually in effect. (See "Two `.env` files" below.)
- **On Netlify**: the var isn't set for the deploy context that's building. Netlify scopes env
  vars per context (Production / Deploy previews / Branch deploys) — a var only added under
  Production won't be present for a PR preview build (`pull/N/head`). Check the variable's scope
  in Site configuration → Environment variables, and set it to all contexts you need, or
  explicitly tick the ones you're missing.

### Turnstile widget just doesn't appear — no console error at all

`NEXT_PUBLIC_TURNSTILE_SITE_KEY` is empty or unset. The code has an intentional silent
early-return (`if (!TURNSTILE_SITE_KEY) return;`) — this is the documented dev-bypass path, not a
bug, but it means a blank key fails **silently and identically everywhere** (localhost, ngrok,
Netlify) with nothing in the console to point at it. This is the single most common trap because
it produces the same "just isn't there" symptom that a Cloudflare-side domain-allowlist problem
does — check the env var value is actually non-empty _first_, before chasing Cloudflare settings.

Fix: paste the real Site Key from Cloudflare dashboard → Turnstile → your site into
`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, restart `npm run dev` (required — `NEXT_PUBLIC_*` vars are baked
in at build/start time, not hot-reloaded), and set the same value in Netlify.

### Turnstile widget disappears specifically after navigating Back then Next again

Not an env issue — this was a real code bug (fixed): the widget's container div fully
unmounts/remounts on every step change (`AnimatePresence key={step}`), but the "already rendered"
guard didn't reset, so it skipped re-rendering into the new container. Already fixed in
`RegisterForm.tsx`'s Turnstile `useEffect` — if you see this again, it's a regression in that
effect's cleanup, not a config problem.

### Cloudflare Turnstile rejects the widget (a numeric error code appears in console, e.g. 400020)

The current domain isn't in the Cloudflare Turnstile site's allowed-domains list. Add it —
`localhost` is included by default in most setups, but your ngrok subdomain (changes every ngrok
restart on the free tier) and your Netlify domain(s) need to be added explicitly, every time the
ngrok subdomain changes.

### Netlify build fails at "Secrets scanning detected secrets in build output"

False positive for `NEXT_PUBLIC_*` vars — they're _supposed_ to be in the client bundle, that's
what the prefix means. Also flags anything whose value happens to coincidentally match a literal
string elsewhere in the code (e.g. a contact email in the footer that happens to equal
`RESEND_FROM_EMAIL`'s value) — coincidence, not an actual leak of the env var.

Fix: Netlify env vars → add `SECRETS_SCAN_OMIT_KEYS` with value:

```
NEXT_PUBLIC_APP_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY,NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_TURNSTILE_SITE_KEY,RESEND_FROM_EMAIL
```

Do **not** add the real secrets to this list — leave them actively scanned, so the build still
fails loudly if one of them ever genuinely ends up in client-visible output.

### `next.config.ts` — `allowedDevOrigins` and ngrok

Must be a **bare hostname**, no `https://` prefix, no path:

```ts
allowedDevOrigins: ["your-subdomain.ngrok-free.app"], // ✅
allowedDevOrigins: ["https://your-subdomain.ngrok-free.app/webhook"], // ❌ wrong on both counts
```

Wrong format here silently blocks the dev server's JS/HMR requests from that origin — the page
loads (server-rendered HTML), but client-side JS never finishes hydrating, so anything relying on
JS (Framer Motion `whileInView` reveals, the Turnstile widget, event handlers) stays broken with
no obvious error. ngrok's free tier gives you a new subdomain every restart, so this line needs
updating each session unless you're on a paid ngrok plan with a reserved domain.

### Two `.env` files with different values

Next.js loads `.env.local` with **higher priority than `.env`** — if both exist with different
values for the same key, `.env.local` silently wins and whatever you edited in `.env` has no
effect. If you're not sure which one is authoritative, check both:

```bash
grep -n "" .env .env.local 2>/dev/null
```

and either delete the one you don't want, or make sure you're editing the one that's actually in
effect (`.env.local`, in this project's history).

## General checklist when something env-related breaks

1. Confirm the var is non-empty in whichever `.env*` file is actually in effect locally (see
   above — check both, prioritize `.env.local`).
2. Confirm it's set in Netlify, scoped to the deploy context that's failing.
3. If it's a `NEXT_PUBLIC_*` var, confirm you restarted `npm run dev` / triggered a fresh Netlify
   build after changing it — these are baked in at build time, not hot-reloaded.
4. If it's a Turnstile var specifically, also check the current domain (ngrok subdomain changes
   every restart) is in Cloudflare's allowed-domains list.
5. Never paste real secret values into chat/tickets/logs — name the variable and where you're
   checking it instead; rotate anything that already got pasted somewhere it shouldn't have.
