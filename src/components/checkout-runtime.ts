"use client";
import {
  refreshSaleCatalog,
  saveSale,
  recoverSplitSale,
  recoverSingleSale,
} from "@/app/(shop)/record-sale/actions";
import { requestSaleReview, type SaleReviewResult } from "@/domain/sale-review-http";
import type { ExactCheckoutPriceVersion } from "@/domain/exact-checkout-review";
import type { ConfirmedDepotPayment } from "@/domain/shared-depot-checkout";
import type { IssuedCrateSelection } from "@/domain/depot-issued-crate-checkout";
import type { CheckoutDepositRates } from "@/domain/checkout-deposit";

export type RecoveredCheckoutSale = {  saleId: string;
  newlySaved?: boolean;
  confirmedCrateAndChange?: { changeOwed: number; pocketCount: number };
};

type CheckoutSaveResponse=Awaited<ReturnType<typeof saveSale>> |
  {recovered:RecoveredCheckoutSale;error?:undefined} |
  {error:string;code:"sale_not_saved"|"save_uncertain";canCloseMissingRequest?:true};

export type CheckoutRuntime = {
  kind: "shop" | "depot";
  /** Rehearsal must never claim a request ID or show a save control. */
  readOnly?: boolean;
  optionalDepositEnabled?: boolean;
  depositAgreementEnabled?: boolean;
  mixedPreviousBalanceEnabled?: boolean;
  splitOwedEmptiesEnabled?: boolean;
  extraEmptiesEnabled?: boolean;
  previewOlderEmpties?(
    customerId: string,
    crateIds: string[],
    bottleTypes: string[],
  ): Promise<{ ok: true; balances: import("@/domain/checkout-extra-empties-draft").CheckoutExtraEmptyBalance[] } | { ok: false; message: string }>;
  /** Exact depot crate stock allowed for the issued-crate checkout option. */
  issuedCrates?: (IssuedCrateSelection & {name:string})[];
  bareCrates?: (IssuedCrateSelection & {name:string})[];
  ordinaryBareCratesEnabled?: boolean;
  combinedCarryDepositEnabled?: boolean;
  requireIssuedCrateForRehearsal?: boolean;
  /** Current exact checkout is available only in the isolated rehearsal. */
  exactPricing?: boolean;
  looseRetailPriceEnabled?: boolean;
  exactPriceVersion?: ExactCheckoutPriceVersion;
  refreshSaleCatalog: typeof refreshSaleCatalog;
  readBalance(customerId: string, signal: AbortSignal): Promise<Response>;
  requestSaleReview(customerId:string,signal?:AbortSignal):Promise<SaleReviewResult & {depositRates?:CheckoutDepositRates|null}>;
  initialDepositRates?:CheckoutDepositRates|null;
  rememberBlockedRetailPrice?(productId: string): Promise<boolean>;
  refreshDepositPrices?(): Promise<CheckoutDepositRates | null>;
  saveSale(requestId:string,draft:Parameters<typeof saveSale>[1],confirmed:ConfirmedDepotPayment):Promise<CheckoutSaveResponse>;
  recoverSale(requestId:string,draft:Parameters<typeof saveSale>[1]):Promise<CheckoutSaveResponse>;
  /** Optional explicit close; the existing request is checked and fenced atomically. */
  closeMissingSale?(requestId:string,draft:Parameters<typeof saveSale>[1]):Promise<CheckoutSaveResponse>;
  splitEnabled: boolean;
  multiEnabled: boolean;
  links: {
    signIn: string;
    receipt(id: string): string;
    customer(id: string): string;
    product(id: string): string;
    sellingPrices?(productId: string, unit: "crate" | "bottle"): string;
    paymentReceipt?(id: string): string;
    customers?: string;
  };
};

/** Original shop behaviour. A depot adapter must provide every operation
 * explicitly; there is no fallback from the depot to these routes. */
export const originalCheckout: CheckoutRuntime = {
  kind: "shop",
  refreshSaleCatalog,
  readBalance: (customerId,signal) => fetch("/api/sales/customer-balance", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({customerId}),
    signal,
  }),
  requestSaleReview,
  saveSale,
  recoverSale: (id,draft) =>
    draft.paymentMode==="split"||draft.paymentMode==="multi"
      ? recoverSplitSale(id,draft)
      : recoverSingleSale(id,draft),
  splitEnabled: process.env.NEXT_PUBLIC_SPLIT_TENDER_ENABLED==="true",
  multiEnabled: process.env.NEXT_PUBLIC_MULTI_TENDER_ENABLED==="true",
  links: {
    signIn:"/sign-in?next=/record-sale",
    receipt:id=>"/receipts/sale/"+id,
    customer:id=>"/customers/"+id,
    product:id=>"/products/"+id+"/edit",
    paymentReceipt:id=>"/receipts/payment/"+id,
  },
};
