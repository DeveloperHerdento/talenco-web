import "server-only";

const REQUIRED_SERVER = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "TURNSTILE_SECRET_KEY",
  "XENDIT_SECRET_KEY",
  "PEEKA_FORWARD_SECRET",
  "ADMIN_PASSWORD",
  "PAYMENT_SERVICE_URL",
  "PAYMENT_APP_KEY",
  "PAYMENT_WEBHOOK_SECRET",
] as const;

const REQUIRED_PUBLIC = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_APP_URL",
] as const;

const isCiBuild =
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.NEXT_PHASE === "phase-production-build";

for (const key of [...REQUIRED_SERVER, ...REQUIRED_PUBLIC]) {
  if (process.env[key]) continue;
  if (!isCiBuild) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  process.env[key] = key.endsWith("_URL")
    ? "https://build-placeholder.invalid"
    : "build-placeholder";
}

export const env = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
  resendApiKey: process.env.RESEND_API_KEY!,
  resendFromEmail: process.env.RESEND_FROM_EMAIL!,
  upstashRedisUrl: process.env.UPSTASH_REDIS_REST_URL!,
  upstashRedisToken: process.env.UPSTASH_REDIS_REST_TOKEN!,
  turnstileSecretKey: process.env.TURNSTILE_SECRET_KEY!,
  xenditSecretKey: process.env.XENDIT_SECRET_KEY!,
  // Verifies the HMAC signature peeka (peekainsight.com) attaches when it relays a Xendit
  // webhook to us — Xendit itself now calls peeka, not this app, directly (Netlify function limits).
  peekaForwardSecret: process.env.PEEKA_FORWARD_SECRET!,
  adminPassword: process.env.ADMIN_PASSWORD!,
  paymentServiceUrl: process.env.PAYMENT_SERVICE_URL!.replace(/\/+$/, ""),
  paymentAppKey: process.env.PAYMENT_APP_KEY!,
  paymentWebhookSecret: process.env.PAYMENT_WEBHOOK_SECRET!,
  appUrl: (() => {
    const u = process.env.NEXT_PUBLIC_APP_URL!;
    return u.startsWith("http") ? u : `https://${u}`;
  })(),
  // Optional — when set, payment reconciliation problems email this address (see lib/alerts.ts).
  opsAlertEmail: process.env.OPS_ALERT_EMAIL || null,
};
