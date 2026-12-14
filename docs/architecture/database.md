# Database Migration — Full Reference

Consolidated copy of the Supabase schema for the Talenco registration and payment system, as the
code uses it today. The step-by-step version with testing context is in
[`../guides/payment-testing.md`](../guides/payment-testing.md) (steps 1, 1b, 1c); the SQL there and here must match.

Target: PostgreSQL via Supabase. No ORM or migration framework is used — schema changes are applied
by hand through **Supabase Dashboard → SQL Editor**. There is no `migrations/` folder in this repo.

## 1. Tables at a glance

| Table                      | Rows                                 | Purpose                                                                  | Written by                                                        |
| -------------------------- | ------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `registrations`            | 1 per applicant                      | Profile fields, `status`, chosen scheme, payment-service order mirror    | `/api/register`, `/api/payment/checkout`, `/api/payments/webhook` |
| `processed_payment_events` | 1 per processed event                | Dedupes payment-service webhook redeliveries                             | `/api/payments/webhook`                                           |
| `installment_plans`        | legacy, 1 per installment registrant | **Read-only history** of the retired installment path, shown in `/admin` | nothing (no new writes)                                           |
| `installments`             | legacy, 4 per plan                   | **Read-only history**, shown in `/admin`                                 | nothing (no new writes)                                           |

Relationships: `installment_plans.registration_id → registrations.id` (cascade delete),
`installments.plan_id → installment_plans.id` (cascade delete).

`registrations.payment_type` is `'full'` for every checkout the code writes now. Older rows can hold
`'installment'` (or the earlier `'dp'`); `/admin` and `/my` still recognise `'installment'`.

## 2. Full migration script

Run top to bottom on a fresh Supabase project. See §3 for re-running pieces on an existing database.

```sql
create extension if not exists "pgcrypto";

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

alter table registrations
  add column scheme            text,                -- 'online' | 'onsite'
  add column payment_type      text,                -- 'full' (new checkouts); 'installment' only on legacy rows
  add column expected_amount   int,                 -- read by /my; no longer written
  add column expected_currency text,                -- read by /my; no longer written
  add column display_amount    int,                 -- JPY shown to the applicant, set at checkout
  add column paid_at           timestamptz;

alter table registrations
  add column if not exists payment_order_id  text unique,             -- payment-service order id (ord_...)
  add column if not exists payment_status    text,                    -- pending | active | paid | past_due | canceled | null
  add column if not exists payment_version   int not null default 0,  -- order.version of the last applied event
  add column if not exists installments_paid int not null default 0;  -- count of PAID installments in the order snapshot

create table if not exists processed_payment_events (
  id          text primary key,                                       -- event id (evt_...)
  received_at timestamptz not null default now()
);

-- Legacy history (read-only). /admin queries these two tables, so create them even on a fresh project.
create table installment_plans (
  id                  uuid primary key default gen_random_uuid(),
  registration_id     uuid not null references registrations(id) on delete cascade,
  currency            text not null,
  xendit_customer_id  text,
  payment_token_id    text,
  card_last4          text,
  status              text not null default 'pending',  -- pending | active | completed | failed
  created_at          timestamptz not null default now()
);

create unique index installment_plans_registration_idx on installment_plans (registration_id);

create table installments (
  id                         uuid primary key default gen_random_uuid(),
  plan_id                    uuid not null references installment_plans(id) on delete cascade,
  installment_no             int not null,            -- 1..4
  amount                     int not null,
  due_date                   date not null,
  status                     text not null default 'scheduled',
  -- scheduled | charging | paid | failed | manual_pending
  attempt_count              int not null default 0,
  xendit_payment_request_id  text,
  paid_at                    timestamptz,
  manual_session_id          text,
  manual_session_expires_at  timestamptz,
  created_at                 timestamptz not null default now()
);

create index installments_plan_idx on installments (plan_id);
create index installments_due_idx  on installments (status, due_date);
```

## 3. Notes for applying against an existing database

- **`registrations` already exists:** skip the `create table` and its two indexes; run only the
  `alter table` blocks. `add column if not exists` is safe to repeat; plain `add column` errors if the
  column is already there, so drop those lines for columns you already have.
- **Existing projects** often also carry `xendit_session_id`, `xendit_session_expires_at`,
  `xendit_payment_id` and an index on `xendit_session_id`. No code reads or writes them now (see §4).
- Everything else is a one-time `create table`; re-running it against a database that has the table
  errors.

## 4. Removed / legacy schema (do not implement)

- **`xendit_*` columns on `registrations`** (`xendit_session_id`, `xendit_session_expires_at`,
  `xendit_payment_id`) — used by the removed direct-Xendit flow. Harmless to leave; safe to drop
  after the owner confirms nothing external reads them.
- **`balance_*` columns on `registrations`** — from an earlier "down payment + balance" flow, removed
  long ago. Safe to drop:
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
- **`installment_plans` / `installments`** — retired on 2026-12-14. Keep them: `/admin` still shows
  their history (`INSTALLMENT_COUNT = 4` in `lib/constants/payment.ts` is kept only for that view).
  Do not add new writes.
- **`orders` + `installment_schedules`** — an early, never-implemented schema referenced only in repo
  history. Do not create these tables; nothing queries them.

## 5. Row Level Security

RLS is **not required**. Every query goes through the Supabase service-role client, server-side only
(`lib/supabase.ts`); no client-side Supabase access exists in this app. RLS can be enabled as optional
defense-in-depth, but the app does not depend on it. See `payment-flow.md` → "Security decisions".

## 6. Known gap: `failed` status

`failed` is defined in the status enum of `registrations.status`, `installment_plans.status` and
`installments.status` (the latter two as history) but is never written by any code path today. Not a
bug (nothing depends on it); it matters only if a stuck registration ever needs an admin to unblock
re-registration manually.

## 7. Source of truth

The SQL here and in `../guides/payment-testing.md` (steps 1, 1b, 1c) is the same; if they disagree, fix both.
The columns the code actually touches are visible in `app/api/register/route.ts`,
`app/api/payment/checkout/route.ts`, `app/api/payments/webhook/route.ts`, `app/[lang]/my/page.tsx`
and `app/admin/page.tsx`.
