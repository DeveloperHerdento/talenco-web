import { describe, it, expect } from "vitest";
import {
  PROGRAM_FEES,
  resolveAmount,
  resolveDisplayAmount,
  formatJpy,
  formatIdr,
} from "./payment";

describe("formatIdr", () => {
  it("formats the IDR charge with Indonesian separators", () => {
    expect(formatIdr(PROGRAM_FEES.online.amountIdr)).toBe("Rp 3.367.102");
    expect(formatIdr(PROGRAM_FEES.onsite.amountIdr)).toBe("Rp 33.671.020");
  });
});

describe("resolveAmount / resolveDisplayAmount", () => {
  it("returns the IDR charge amount for each scheme", () => {
    expect(resolveAmount("online")).toBe(PROGRAM_FEES.online.amountIdr);
    expect(resolveAmount("onsite")).toBe(PROGRAM_FEES.onsite.amountIdr);
  });

  it("returns the JPY display amount for each scheme", () => {
    expect(resolveDisplayAmount("online")).toBe(29_800);
    expect(resolveDisplayAmount("onsite")).toBe(298_000);
  });
});

describe("formatJpy", () => {
  it("formats with a yen sign and thousands separators", () => {
    expect(formatJpy(29_800)).toBe("¥29,800");
    expect(formatJpy(0)).toBe("¥0");
  });
});
