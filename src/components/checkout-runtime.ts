"use client";
import {
  refreshSaleCatalog,
  saveSale,
  recoverSplitSale,
} from "@/app/(shop)/record-sale/actions";
import { requestSaleReview } from "@/domain/sale-review-http";

export type CheckoutRuntime = {
  kind: "shop" | "depot";
  /** Rehearsal must never claim a request ID or show a save control. */
  readOnly?: boolean;
  refreshSaleCatalog: typeof refreshSaleCatalog;
  readBalance(customerId: string, signal: AbortSignal): Promise<Response>;
  requestSaleReview: typeof requestSaleReview;
  saveSale: typeof saveSale;
  recoverSale: typeof saveSale;
  splitEnabled: boolean;
  multiEnabled: boolean;
  links: {
    signIn: string;
    receipt(id: string): string;
    customer(id: string): string;
    product(id: string): string;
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
      : saveSale(id,draft),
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
