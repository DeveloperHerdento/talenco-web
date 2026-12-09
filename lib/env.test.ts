import { afterEach, describe, expect, it, vi } from "vitest";

const loadEnv = async () => {
  vi.resetModules();
  return (await import("./env")).env;
};

const clearRequired = () => {
  for (const key of [
    "SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_APP_URL",
    "PAYMENT_SERVICE_URL",
  ]) {
    vi.stubEnv(key, "");
  }
};

describe("env", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("throws on a missing variable outside a CI build", async () => {
    clearRequired();
    vi.stubEnv("GITHUB_ACTIONS", "");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await expect(loadEnv()).rejects.toThrow(
      "Missing required environment variable",
    );
  });

  it("throws on a missing variable in CI at runtime", async () => {
    clearRequired();
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("NEXT_PHASE", "");
    await expect(loadEnv()).rejects.toThrow(
      "Missing required environment variable",
    );
  });

  it("fills placeholders during a GitHub Actions build", async () => {
    clearRequired();
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    const env = await loadEnv();
    expect(env.supabaseServiceKey).toBe("build-placeholder");
    expect(env.supabaseUrl).toBe("https://build-placeholder.invalid");
    expect(env.paymentServiceUrl).toBe("https://build-placeholder.invalid");
    expect(env.appUrl).toBe("https://build-placeholder.invalid");
  });

  it("keeps real values during a GitHub Actions build", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "real-key");
    const env = await loadEnv();
    expect(env.supabaseServiceKey).toBe("real-key");
  });
});
