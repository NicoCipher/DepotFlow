import { isUuid } from "./ids.ts";

export type PaymentOffer = { id: string; receipt_number: string; business_date: string; amount: number; method: string };
export type SalePayments = { paidLater: Record<string, number>; dayAmount: number; offers: PaymentOffer[] };

export function parseSalePayments(value: unknown): SalePayments | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { paidLater, dayAmount, offers } = value as Record<string, unknown>;
  if (!paidLater || typeof paidLater !== "object" || Array.isArray(paidLater) ||
      typeof dayAmount !== "number" || !Number.isSafeInteger(dayAmount) || dayAmount < 0 ||
      !Array.isArray(offers)) return null;
  const totals = Object.entries(paidLater);
  if (totals.some(([id, amount]) => !isUuid(id) || !Number.isSafeInteger(amount) || amount <= 0)) return null;
  if (offers.some(p => !p || typeof p.id !== "string" || !isUuid(p.id) ||
    typeof p.receipt_number !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.business_date) ||
    typeof p.method !== "string" || !Number.isSafeInteger(p.amount) || p.amount <= 0)) return null;
  return { paidLater: Object.fromEntries(totals), dayAmount, offers };
}

export function salePaymentStatus(total: number, checkout: number, later: number) {
  // Only new whole-naira payments are added; preserve the original sale's kobo.
  const toKobo = (n: number) => Math.round(n * 100);
  const paid = toKobo(checkout) + toKobo(later);
  const value = toKobo(total);
  return { received: paid / 100, remaining: Math.max(0, value - paid) / 100,
    status: paid === 0 ? "unpaid" as const : paid >= value ? "paid" as const : "partial" as const };
}
