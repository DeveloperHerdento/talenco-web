export const PROGRAM_FEES = {
  online: {
    amountIdr: 3_367_102,
    amountJpy: 29_800,
    nameJa: "オンラインプログラム",
    nameEn: "Online Program",
  },
  onsite: {
    amountIdr: 33_671_020,
    amountJpy: 298_000,
    nameJa: "オンサイトプログラム",
    nameEn: "On-Site Program",
  },
} as const;

export type ProgramScheme = keyof typeof PROGRAM_FEES;

export const XENDIT_CURRENCY = "IDR" as const;

export type PaymentType = "full" | "installment";

export function resolveAmount(scheme: ProgramScheme): number {
  return PROGRAM_FEES[scheme].amountIdr;
}

export function resolveDisplayAmount(scheme: ProgramScheme): number {
  return PROGRAM_FEES[scheme].amountJpy;
}

export function formatJpy(amount: number): string {
  return `¥${amount.toLocaleString("ja-JP")}`;
}

export function formatIdr(amount: number): string {
  return `Rp ${amount.toLocaleString("id-ID")}`;
}

export const INSTALLMENT_COUNT = 4;

export const INSTALLMENTS_ENABLED = false;

export const INSTALLMENT_PAYMENT_DEADLINE = new Date(
  "2026-11-04T00:00:00+07:00",
);

export const INSTALLMENT_MIN_DAYS_REMAINING = 4;

export type InstallmentDue = { installmentNo: number; dueDate: Date };

export function resolveInstallmentSchedule(
  now: Date = new Date(),
): InstallmentDue[] | null {
  const msRemaining = INSTALLMENT_PAYMENT_DEADLINE.getTime() - now.getTime();
  const daysRemaining = msRemaining / (24 * 60 * 60 * 1000);
  if (daysRemaining < INSTALLMENT_MIN_DAYS_REMAINING) return null;

  const gapMs = msRemaining / (INSTALLMENT_COUNT - 1);
  return Array.from({ length: INSTALLMENT_COUNT }, (_, i) => ({
    installmentNo: i + 1,
    dueDate:
      i === INSTALLMENT_COUNT - 1
        ? INSTALLMENT_PAYMENT_DEADLINE
        : new Date(now.getTime() + gapMs * i),
  }));
}

export function resolveInstallmentAmounts(scheme: ProgramScheme): number[] {
  const total = PROGRAM_FEES[scheme].amountIdr;
  const base = Math.floor(total / INSTALLMENT_COUNT);
  const amounts = Array.from({ length: INSTALLMENT_COUNT }, () => base);
  amounts[INSTALLMENT_COUNT - 1] += total - base * INSTALLMENT_COUNT;
  return amounts;
}

export function resolveDisplayInstallmentAmounts(
  scheme: ProgramScheme,
): number[] {
  const total = PROGRAM_FEES[scheme].amountJpy;
  const base = Math.floor(total / INSTALLMENT_COUNT);
  const amounts = Array.from({ length: INSTALLMENT_COUNT }, () => base);
  amounts[INSTALLMENT_COUNT - 1] += total - base * INSTALLMENT_COUNT;
  return amounts;
}
