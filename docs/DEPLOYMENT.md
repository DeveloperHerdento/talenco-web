# Deployment — talenco-web (Docker)

The site currently runs on **Netlify** (see [`guides/netlify-deployment.md`](guides/netlify-deployment.md)). This document is the
Docker deployment, which works alongside it; the hosting switch is a later decision. There is no CI/CD to a server yet
(no `deploy.yml`), so images are built and started by hand with the commands below.

|               | Staging                                       | Production                                    |
| ------------- | --------------------------------------------- | --------------------------------------------- |
| URL           | TODO(owner)                                   | TODO(owner)                                   |
| Server folder | `/opt/talenco-web/staging`                    | `/opt/talenco-web/production`                 |
| Image         | `ghcr.io/developerherdento/talenco-web:<tag>` | `ghcr.io/developerherdento/talenco-web:<tag>` |

External services (no containers): Supabase, Upstash Redis, Resend, Cloudflare Turnstile, payment-service (which owns the Xendit integration).
Set them up with steps 1–7 of [`guides/netlify-deployment.md`](guides/netlify-deployment.md) first.
The image is built on `node:24-alpine` (build and runtime stages); Dependabot ignores major Node bumps for the Dockerfile.
The image is built on `node:24-alpine` (build and runtime stages).

## A. One-time setup per environment

1. Server: Docker, nginx, certbot; only ports 22/80/443 open.
2. Folder `/opt/talenco-web/<stage>/` with `docker-compose.yml` (from this repo) and `.env` (`chmod 600`).
3. `.env` on the server:
   - `COMPOSE_PROJECT_NAME=talenco-web-<stage>`, `IMAGE=ghcr.io/developerherdento/talenco-web:<tag>`, `PORT=8001` (host port).
   - Every key from `.env.example`, with that environment's real values.
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_APP_URL` are needed **both** as build args (inlined into the bundle)
     **and** in this `.env` (`lib/env.ts` checks them at runtime). Use the same values in both places.
4. If the image is in GHCR: `docker login ghcr.io` with a token that can only read packages.
5. nginx site proxying to `127.0.0.1:<PORT>`, then `sudo certbot --nginx -d <domain>`.
6. Register the new domain's `https://<domain>/api/payments/webhook` as the app webhook URL in payment-service (see `architecture/payment-flow.md`).

## B. Build and deploy

One image per environment, because `NEXT_PUBLIC_*` values are baked in at build time:

```bash
docker build -t ghcr.io/developerherdento/talenco-web:<stage>-<sha> \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co \
  --build-arg NEXT_PUBLIC_APP_URL=https://<domain> \
  --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site-key> \
  .
docker push ghcr.io/developerherdento/talenco-web:<stage>-<sha>   # or docker save/load to the server

# on the server
cd /opt/talenco-web/<stage>
sed -i 's|^IMAGE=.*|IMAGE=ghcr.io/developerherdento/talenco-web:<stage>-<sha>|' .env
docker compose pull && docker compose up -d
```

Secrets are **never** build args. The Dockerfile sets placeholder values for the server variables only for the
`npm run build` command (Next imports every route while collecting page data, and `lib/env.ts` throws at import when
a variable is missing). The placeholders are not in the final image; a container started without the real values
answers 500 with `Missing required environment variable: …` in `docker compose logs`.
When a required variable is added to `lib/env.ts`, add a placeholder for it in the `Dockerfile` build step too.

Local try-out: build as above with local values, then
`docker run --rm --env-file .env -p 127.0.0.1:3000:3000 <image>` and open http://127.0.0.1:3000.

## C. Verify

```bash
docker compose ps                                # web is "healthy"
curl -fsS http://127.0.0.1:<PORT>/api/health     # {"status":"ok"}
curl -fsS https://<domain>/api/health
```

`/api/health` only says the server is up; it does not check Supabase or other services. Then walk the smoke test in
step 10 of [`guides/netlify-deployment.md`](guides/netlify-deployment.md) (register, email, small real payment, webhook).

## D. Operations

### Rollback

Images are tagged per build (`<stage>-<sha>`). Pin the last good tag and restart:

```bash
cd /opt/talenco-web/production
sed -i 's|^IMAGE=.*|IMAGE=ghcr.io/developerherdento/talenco-web:production-<good-sha>|' .env
docker compose pull && docker compose up -d
```

### Database migrations

Supabase schema changes are applied by hand in the Supabase SQL Editor (see `architecture/database.md`); the container
runs none. Keep them backward compatible (expand → deploy → contract) so a rollback keeps working.

### Backup & restore

Data lives in Supabase (managed backups per the Supabase plan). The container is stateless. TODO(owner): record the
Supabase backup plan and the last restore test.

| Last restore test | Result | By  |
| ----------------- | ------ | --- |
|                   |        |     |

## E. Troubleshooting

| Symptom                                                                              | Cause                                                   | Fix                                                    |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------ |
| `npm ci` fails: `package.json and package-lock.json ... are not in sync`             | lockfile not updated after a `package.json` change      | `npm install`, commit `package-lock.json`, build again |
| `Failed to collect page data` / `Missing required environment variable` during build | a new variable in `lib/env.ts` has no build placeholder | add it to the placeholder list in `Dockerfile`         |
| API routes return 500, log says `Missing required environment variable`              | `.env` on the server is incomplete                      | add the variable, `docker compose up -d`               |
| Links/redirects point at the wrong domain                                            | image built with the wrong `NEXT_PUBLIC_APP_URL`        | rebuild with the right build arg                       |
| timeout waiting for healthy                                                          | server crashed on start                                 | `docker compose logs --tail=100`                       |
| healthy but site unreachable                                                         | nginx, DNS or TLS                                       | `sudo nginx -t`, `sudo certbot certificates`           |
