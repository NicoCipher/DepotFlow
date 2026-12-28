import { isUuid } from "./ids.ts";

export type RefundDue = {
  refundKey: string;
  drink: string;
  amount: number;
  returnedAt: string;
  crates: number;
  bottles: number;
};

export function parseCustomerRefundsDue(value: unknown): RefundDue[] | null {
  if (!Array.isArray(value) || value.length > 21) return null;
  const keys = new Set<string>();
  const refunds: RefundDue[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || !isUuid(row.refundKey) || keys.has(row.refundKey)
        || typeof row.drink !== "string" || !row.drink.trim()
        || typeof row.returnedAt !== "string" || !Number.isFinite(Date.parse(row.returnedAt))
        || ![row.amount,row.crates,row.bottles].every(n => Number.isSafeInteger(n) && n >= 0)
        || row.amount === 0 || row.crates + row.bottles === 0) return null;
    keys.add(row.refundKey);
    refunds.push({refundKey:row.refundKey,drink:row.drink,amount:row.amount,
      returnedAt:row.returnedAt,crates:row.crates,bottles:row.bottles});
  }
  return refunds;
}
