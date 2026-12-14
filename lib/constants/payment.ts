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
