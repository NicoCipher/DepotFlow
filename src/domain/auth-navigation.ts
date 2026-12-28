import { isUuid } from "./ids.ts";

const saleReturnPaths = new Set(["/record-sale", "/record-sale/paused", "/businesses"]);

// Preserve only the exact saved depot receipt path. The path is not an
// access grant; sign-in and the receipt route verify active ownership.
export function receiptReturnDepotId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const [root, businesses, depot, sales, sale, receipt, ...rest] = value.split("/");
  if (
    root !== "" || businesses !== "businesses" || sales !== "sales" ||
    receipt !== "receipt" || rest.length || !depot || !sale ||
    depot.length !== 36 || sale.length !== 36 || !isUuid(depot) || !isUuid(sale)
  ) return null;
  return depot;
}

export function safeSignInReturnPath(value: unknown): string {
  return typeof value === "string" &&
    (saleReturnPaths.has(value) || receiptReturnDepotId(value) !== null)
    ? value : "/";
}
