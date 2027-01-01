import { isUuid } from "./ids.ts";

type SharedReceiptRow = {
  saleId: string; saleDate: string; productName: string;
  kind: "complete-set" | "bare-crate" | "loose-bottle"; unitAmount: number; customAmount?: number;
  originalUnits: number; pockets: number; cratesStillOwed: number; bottlesStillOwed: number;
  creditEarned: number; payoutRecorded: number;
};
export type ReceiptRow = SharedReceiptRow & (
  { productId: string; origin?: undefined; componentKey?: undefined; crateTypeId?: undefined }
  | { productId: null; origin: "carry-crate"; componentKey: string; crateTypeId: string; kind: "bare-crate" }
);
type DepositReturnReceipts = { customerName: string; hasMore: boolean; items: ReceiptRow[] };
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
export function parseDepositReturnReceipts(x: unknown,businessId: string,customerId: string): DepositReturnReceipts|null {
  if (!record(x) || x.businessId!==businessId || x.customerId!==customerId ||
      typeof x.customerName!=="string" || !x.customerName.trim() || typeof x.hasMore!=="boolean" ||
      !Array.isArray(x.items) || x.items.length>3000) return null;
  const items: ReceiptRow[]=[];
  const seen=new Set<string>();
  for(const y of x.items){
    if (!record(y) || typeof y.saleId!=="string" || !isUuid(y.saleId) ||
        typeof y.saleDate!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(y.saleDate) || !Number.isFinite(Date.parse(y.saleDate)) ||
        typeof y.productName!=="string" || !y.productName.trim() ||
        (y.kind!=="complete-set" && y.kind!=="bare-crate" && y.kind!=="loose-bottle") ||
        !count(y.unitAmount) || y.unitAmount===0 || !count(y.originalUnits) || y.originalUnits===0 ||
        !count(y.pockets) || y.pockets<1 || y.pockets>120 || !count(y.cratesStillOwed) || !count(y.bottlesStillOwed) ||
        !count(y.creditEarned) || !count(y.payoutRecorded) || y.payoutRecorded>y.creditEarned ||
        !Number.isSafeInteger(y.unitAmount*y.originalUnits) ||
        (y.customAmount!==undefined && (!count(y.customAmount) || y.customAmount>2147483647)) ||
        y.creditEarned>(typeof y.customAmount==="number"?y.customAmount:y.unitAmount*y.originalUnits) ||
        y.cratesStillOwed>(y.kind==="loose-bottle"?0:y.originalUnits) ||
        y.bottlesStillOwed>(y.kind==="complete-set"?y.originalUnits*y.pockets:y.kind==="loose-bottle"?y.originalUnits:0))
      return null;
    const carrier = y.origin === "carry-crate";
    if (carrier) {
      if (y.productId !== null || y.kind !== "bare-crate" || typeof y.crateTypeId !== "string" ||
          !isUuid(y.crateTypeId) || y.componentKey !== `carry:${y.crateTypeId}:bare-crate`) return null;
    } else if (y.origin !== undefined || y.componentKey !== undefined || y.crateTypeId !== undefined ||
        typeof y.productId !== "string" || !isUuid(y.productId)) return null;
    const id = carrier ? y.saleId+":"+y.componentKey : y.saleId+":"+y.productId+":"+y.kind;
    if(seen.has(id)) return null;
    seen.add(id);
    const shared={saleId:y.saleId,saleDate:y.saleDate,productName:y.productName,kind:y.kind,
      unitAmount:y.unitAmount,...(typeof y.customAmount==="number"?{customAmount:y.customAmount}:{}),originalUnits:y.originalUnits,pockets:y.pockets,cratesStillOwed:y.cratesStillOwed,
      bottlesStillOwed:y.bottlesStillOwed,creditEarned:y.creditEarned,payoutRecorded:y.payoutRecorded};
    if (carrier && typeof y.componentKey === "string" && typeof y.crateTypeId === "string") {
      items.push({...shared, kind:"bare-crate", origin:"carry-crate", productId:null,
        componentKey:y.componentKey, crateTypeId:y.crateTypeId});
    } else if (typeof y.productId === "string") {
      items.push({...shared, kind:y.kind, productId:y.productId});
    } else return null;
  }
  return { customerName:x.customerName,hasMore:x.hasMore,items };
}
