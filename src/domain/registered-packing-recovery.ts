import { matchesPackingOrdinaryDeposit, matchesPackingReceipt, readPackingSaleDraft } from "./packing-sale-draft.ts";
import { sharedCheckoutRecovery } from "./shared-depot-recovery.ts";
import { readSplitDrinkPayment, type DrinkTender } from "./tenant-split-payment.ts";

type ReviewedPacking = Exclude<ReturnType<typeof readPackingSaleDraft>, null | undefined | "needs_review">;

/** Only the exact registered RPC may drive this recovery contract. */
export function registeredPackingRecovery(value: unknown, packing: ReviewedPacking, close: boolean, expectedTenders?: DrinkTender[]) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return sharedCheckoutRecovery({kind:"unavailable"});
  const receipt=value as Record<string,unknown>;
  const expectedPaid=expectedTenders?.reduce((sum, row)=>sum+row.amount,0) ?? 0;
  const tendersMatch=expectedTenders
    ? JSON.stringify(readSplitDrinkPayment(receipt.tenders,expectedPaid))===JSON.stringify(expectedTenders)
    : receipt.tenders == null;
  if (receipt.status==="saved" && typeof receipt.saleId==="string" && tendersMatch &&
    matchesPackingReceipt(receipt.packing,packing.selected,receipt.packingDeposit,packing.deposit) &&
    matchesPackingOrdinaryDeposit(receipt.deposit,packing.ordinaryDeposit))
    return sharedCheckoutRecovery({kind:"saved",saleId:receipt.saleId});
  if (receipt.status==="closed") return sharedCheckoutRecovery({kind:"closed"});
  if (!close && receipt.status==="unknown" && receipt.canClose===true)
    return sharedCheckoutRecovery({kind:"unknown"});
  return sharedCheckoutRecovery({kind:"unavailable"});
}
