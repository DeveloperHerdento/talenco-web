# Changelog

Notable changes per release, newest first. Versions follow `vMAJOR.MINOR.PATCH`.

## Unreleased

- chore: align repository with HGS-STD (CI, PR template, CODEOWNERS, Dependabot, `.env.example`, `.nvmrc`)
- docs: track `docs/`, rename doc files to kebab-case, move plans and archived drafts to git-ignored `docs/notes/`
- build: Docker image (Next.js standalone), `docker-compose.yml`, `/api/health`; Netlify stays the current host
- feat: payment-service integration (checkout, order status poll, signed webhook)
- docs: refresh all docs to the current platform (payment-service full payment, Node 24, Next.js 16.5, removed legacy installment path)
- refactor: remove the legacy direct-Xendit installment path (old webhook, pay-early routes, installment panel); `XENDIT_SECRET_KEY` and `PEEKA_FORWARD_SECRET` are no longer required

## v0.1.0

- Marketing site, bilingual (ja/en) registration wizard, Xendit card and installment payments, admin dashboard
