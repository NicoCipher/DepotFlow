import { isUuid } from "./ids.ts";
import { previewCheckoutChangeOwed } from "./checkout-change-owed.ts";
import { previewCheckoutOutgoingCrate } from "./checkout-outgoing-empty-crate.ts";
import { parseTenderNaira } from "./sale-tenders.ts";
import { EXACT_CHECKOUT_PRICE_VERSION, LEGACY_BASKET_PRICE_VERSION, type ExactCheckoutPriceVersion } from "./exact-checkout-review.ts";

type Payment = Parameters<typeof previewCheckoutChangeOwed>[0];
type CrateReview = Parameters<typeof previewCheckoutOutgoingCrate>[0];
type Crate = Parameters<typeof previewCheckoutOutgoingCrate>[1];

export type ReviewedIssuedCrateSale = {
  businessId: string;
  requestId: string;
  customerId: string;
  businessDate: string;
  reviewedAmount: number;
  previousDebtPayment: number;
  depositAmount: number;
  explicitEmptiesOwed: boolean;
  payment: Payment;
  crateReview: CrateReview;
  crate: Crate;
};

/** Narrow reviewed input for the disposable combined writer. Does not select
 * a writer, change a draft, call Supabase, or reinterpret change as credit. */
export function reviewIssuedCrateSale(input: ReviewedIssuedCrateSale) {
  const { businessId, requestId, customerId, businessDate, payment, crateReview } = input;
  if (![businessId, requestId, customerId].every(isUuid) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
      crateReview.businessId !== businessId || crateReview.customerId !== customerId ||
      input.previousDebtPayment !== 0 || input.depositAmount !== 0 || !input.explicitEmptiesOwed ||
      input.reviewedAmount !== payment.saleTotal || crateReview.quantity !== 1 ||
      payment.methods.length !== 2 || !payment.methods.includes("cash") ||
      !payment.methods.includes("transfer") ||
      Object.entries(payment.received).some(([method, amount]) =>
        method !== "cash" && method !== "transfer" && amount !== "0")) return null;

  const change = previewCheckoutChangeOwed(payment);
  const crate = previewCheckoutOutgoingCrate(crateReview, input.crate);
  if (!change || crate.kind !== "ready" || crateReview.observedAvailable === null) return null;
  const cash = parseTenderNaira(change.received.cash, "cash");
  const transfer = parseTenderNaira(change.received.transfer, "transfer");
  // The writer requires both applied legs to be positive. A full cash
  // refund or zero transfer must never fall through to this RPC.
  if (change.changeOwed >= cash || transfer <= 0) return null;

  return {
    p_business_id: businessId,
    p_request_id: requestId,
    p_customer_id: customerId,
    p_business_date: businessDate,
    p_sale_paid: change.salePaid,
    p_received_cash: cash,
    p_received_transfer: transfer,
    p_change_owed: change.changeOwed,
    p_crate_type_id: crate.crateTypeId,
    p_crate_pockets: crate.pocketCount,
    p_crate_family: crate.family,
    p_reviewed_crate_stock: crateReview.observedAvailable,
  };
}


export type IssuedCrateSelection = {
  crateTypeId: string; pocketCount: number; family: string; observedStock: number;
};
export type ConfirmedIssuedCrate = IssuedCrateSelection & {
  cashReceived: string; transferReceived: string; changeStillOwed: true; emptiesKey: string;
  exactPriceVersion?: ExactCheckoutPriceVersion;
};

/** Preserve a damaged held choice as null so it cannot save as a normal sale. */
export function readConfirmedIssuedCrate(value: unknown): ConfirmedIssuedCrate | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.crateTypeId !== "string" || !isUuid(v.crateTypeId) ||
      typeof v.pocketCount !== "number" || !Number.isSafeInteger(v.pocketCount) || v.pocketCount < 1 || v.pocketCount > 120 ||
      typeof v.family !== "string" || !v.family.trim() || v.family.length > 80 ||
      typeof v.observedStock !== "number" || !Number.isSafeInteger(v.observedStock) || v.observedStock < 1 ||
      typeof v.cashReceived !== "string" || !/^\d{1,10}$/.test(v.cashReceived) ||
      typeof v.transferReceived !== "string" || !/^\d{1,10}$/.test(v.transferReceived) ||
      typeof v.emptiesKey !== "string" || !v.emptiesKey.startsWith('["owe-empties-this-sale-v1",') ||
      v.emptiesKey.length > 20000 || v.changeStillOwed !== true ||
      (v.exactPriceVersion!==undefined && v.exactPriceVersion!==EXACT_CHECKOUT_PRICE_VERSION &&
        v.exactPriceVersion!==LEGACY_BASKET_PRICE_VERSION)) return null;
  return { crateTypeId:v.crateTypeId,pocketCount:v.pocketCount,family:v.family,observedStock:v.observedStock,
    cashReceived:v.cashReceived,transferReceived:v.transferReceived,emptiesKey:v.emptiesKey,changeStillOwed:true,
    ...(v.exactPriceVersion!==undefined ? {exactPriceVersion:v.exactPriceVersion} : {}) };
}
