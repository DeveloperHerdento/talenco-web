# Database Migration — Full Reference

Consolidated, single-source copy of the Supabase schema for the Talenco registration & payment
system. This is a reporting/reference document — the copy-pasteable, step-by-step version (with
testing context) lives in `docs/testing-payment.md` (steps 1 and 1b); this file exists to give a
clean, complete picture of the schema as it stands today, in one place.

Target: PostgreSQL via Supabase. No ORM / migration framework is used — schema changes are applied
by hand through **Supabase Dashboard → SQL Editor**. There is no `migrations/` folder in this repo.

## 1. Tables at a glance

| Table               | Rows                                       | Purpose                                                                                         |
| ------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `registrations`     | 1 per applicant                            | Profile fields from the register wizard, status, payment method, Xendit session/payment linkage |
| `installment_plans` | 1 per registration on the installment path | Plan-level state — Xendit customer, saved card token, status                                    |
| `installments`      | 4 per plan (fixed)                         | Per-installment amount, due date, charge status                                                 |

Relationships: `installment_plans.registration_id → registrations.id` (cascade delete),
`installments.plan_id → installment_plans.id` (cascade delete).

## 2. Full migration script

Run top to bottom on a fresh Supabase project. See §3 for notes on re-running pieces against an
existing database.

```sql
-- ============================================================
-- 0. Extensions
-- ============================================================
create extension if not exists "pgcrypto";

-- ============================================================
-- 1. registrations
-- ============================================================
create table registrations (
  id              uuid primary key default gen_random_uuid(),
  access_token    uuid not null default gen_random_uuid(),
  email           text not null,
  full_name       text not null,
  phone           text not null,
  line_id         text not null,
  current_status  text not null,
  university      text not null,
  major           text not null,
  job_title       text,
  english_level   text not null,
  studied_abroad  boolean not null default false,
  overseas_work   boolean not null default false,
  reasons         text[] not null default '{}',
  career_goal     text not null,
  hear_about      text not null,
  next_step       text not null,
  locale          text not null default 'ja',
  status          text not null default 'pending',  -- pending | paid | failed
  created_at      timestamptz not null default now()
);

create unique index registrations_email_idx on registrations (lower(email))
  where status != 'failed';

create unique index registrations_access_token_idx on registrations (access_token);

-- Xendit payment columns (full payment path)
alter table registrations
  add column scheme                    text,
  add column payment_type              text,          -- 'dp' | 'full' | 'installment'
  add column xendit_session_id         text,
  add column xendit_session_expires_at timestamptz,
  add column xendit_payment_id         text,
  add column expected_amount           int,
  add column expected_currency         text,
  add column display_amount            int,           -- JPY equivalent, locked in with expected_amount
  add column paid_at                   timestamptz;

create index registrations_xendit_session_idx on registrations (xendit_session_id);

-- ============================================================
-- 2. installment_plans
-- ============================================================
create table installment_plans (
  id                  uuid primary key default gen_random_uuid(),
  registration_id     uuid not null references registrations(id) on delete cascade,
  currency            text not null,
  xendit_customer_id  text,             -- Xendit's customer record, created alongside the plan
  payment_token_id    text,             -- set once installment 1's saved-card token is activated
  card_last4          text,             -- display only — never the token itself, never full PAN
  status              text not null default 'pending',  -- pending | active | completed | failed
  created_at          timestamptz not null default now()
);

create unique index installment_plans_registration_idx on installment_plans (registration_id);

-- ============================================================
-- 3. installments
-- ============================================================
create table installments (
  id                         uuid primary key default gen_random_uuid(),
  plan_id                    uuid not null references installment_plans(id) on delete cascade,
  installment_no             int not null,            -- 1..4, fixed
  amount                     int not null,
  due_date                   date not null,           -- deadline-derived, see lib/constants/payment.ts
  status                     text not null default 'scheduled',
  -- scheduled | charging | paid | failed | manual_pending
  attempt_count              int not null default 0,
  xendit_payment_request_id  text,                    -- shared across rows paid together via "pay all"
  paid_at                    timestamptz,
  manual_session_id          text,                    -- Sessions-API fallback link (not yet wired)
  manual_session_expires_at  timestamptz,
  created_at                 timestamptz not null default now()
);

create index installments_plan_idx on installments (plan_id);
create index installments_due_idx  on installments (status, due_date);
```

## 3. Notes for applying against an existing database

- **`registrations` already exists** (you've been testing `/api/register`): skip the `create table`
  and its two indexes, run only the two `alter table` / `create index` blocks under §2.1.
- **`locale` predates the `/my` status page**: it's `add column`-safe to re-run —
  `alter table registrations add column if not exists locale text not null default 'ja';`
- Everything else in the script is a one-time `create table` — re-running it against a database
  that already has the table will error (Postgres has no `create table if not exists` semantics
  here that would be safe to rely on).

## 3b. payment-service mirror (run once on an existing database)

Payment status now comes from events sent by the payment-service (see
`payment-service/docs/integration/CONTRACT.md`). These columns are a mirror: only
`app/api/payments/webhook/route.ts` writes them, and only when the event's `order.version` is
newer than `payment_version`.

```sql
alter table registrations
  add column if not exists payment_order_id  text unique,                -- service order id (ord_…)
  add column if not exists payment_status    text,                       -- pending | active | paid | past_due | canceled | null
  add column if not exists payment_version   int not null default 0,     -- order.version of the last applied event
  add column if not exists installments_paid int not null default 0;

create table if not exists processed_payment_events (
  id          text primary key,                                         -- event id (evt_…), dedupes redeliveries
  received_at timestamptz not null default now()
);
```

## 4. Removed / legacy schema (do not implement)

- **`balance_*` columns on `registrations`** — from an earlier "down payment + balance" flow that
  has since been removed from the app (`balance_amount`, `balance_currency`,
  `display_balance_amount`, `balance_session_id`, `balance_session_expires_at`,
  `balance_payment_id`, `balance_paid_at`). Nothing in the codebase writes to them anymore. Harmless
  to leave on an existing project; safe to drop:
  ```sql
  alter table registrations
    drop column if exists balance_amount,
    drop column if exists balance_currency,
    drop column if exists display_balance_amount,
    drop column if exists balance_session_id,
    drop column if exists balance_session_expires_at,
    drop column if exists balance_payment_id,
    drop column if exists balance_paid_at;
  ```
- **`orders` + `installment_schedules`** — an early, never-implemented schema referenced only in
  repo history. Unrelated to the real `installment_plans` / `installments` tables above. Do not
  create these tables; nothing queries them.

## 5. Row Level Security

RLS is **not required**. Every query goes through the Supabase service-role client, server-side
only (`lib/supabase.ts`) — no client-side Supabase access exists in this app. RLS can be enabled as
optional defense-in-depth, but the app does not depend on it. See "RLS" in `docs/payment.md` for
the full rationale.

## 6. Known gap: `failed` status

`failed` is defined in the status enum on all three tables (`registrations.status`,
`installment_plans.status`, `installments.status`) but is **never written by any code path today**
— confirmed by a full audit of the codebase. Not a bug (nothing depends on it), but worth knowing
if a stuck/incomplete registration ever needs an admin to unblock re-registration manually.

## 7. Source of truth

This document is a consolidated snapshot. If it and `docs/testing-payment.md` (steps 1 / 1b) ever
disagree, treat `docs/testing-payment.md` as authoritative and update this file to match — that
file is referenced directly from `README.md` → "Database" as the copy-pasteable source.
