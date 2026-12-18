import { isUuid } from "./ids.ts";

type ChangeReceipt = {
  sale_id: string; receipt_number: string | null; business_date: string | null;
  amount: number; status: "open" | "review";
};

function integer(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

export function readCustomerMoneySnapshot(value: unknown) {
  if (typeof value !== "object" || value === null) return null;
  const v=value as Record<string,unknown>;
  if (!integer(v.customer_owes) || !integer(v.open_count) || !integer(v.review_count) ||
      (v.review_count === 0 ? !integer(v.depot_owes) : v.depot_owes !== null) ||
      !Array.isArray(v.receipts) || v.receipts.length > 20 ||
      v.receipts.length !== Math.min(v.review_count+v.open_count,20)) return null;
  const receipts: ChangeReceipt[]=[];
  const seen=new Set<string>();
  for (const r of v.receipts) {
    if (!r || typeof r !== "object" || !isUuid(r.sale_id) || seen.has(r.sale_id) ||
        !integer(r.amount) || r.amount <= 0 || (r.status !== "review" && r.status !== "open") ||
        (typeof r.receipt_number !== "string" && r.receipt_number !== null) ||
        (r.business_date !== null && (typeof r.business_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.business_date)))) return null;
    seen.add(r.sale_id);
    receipts.push({sale_id:r.sale_id,receipt_number:r.receipt_number,business_date:r.business_date,amount:r.amount,status:r.status});
  }
  if (receipts.filter(r=>r.status==="review").length!==Math.min(v.review_count,20)) return null;
  return {customerOwes:v.customer_owes,depotOwes:v.depot_owes as number|null,reviewCount:v.review_count,openCount:v.open_count,receipts};
}
