import { matchesPackingOrdinaryDeposit, matchesPackingReceipt, readPackingSaleDraft } from "./packing-sale-draft.ts";
import { sharedCheckoutRecovery } from "./shared-depot-recovery.ts";

type ReviewedPacking = Exclude<ReturnType<typeof readPackingSaleDraft>, null | undefined | "needs_review">;

/** Only the exact registered RPC may drive this recovery contract. */
export function registeredPackingRecovery(value: unknown, packing: ReviewedPacking, close: boolean) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return sharedCheckoutRecovery({kind:"unavailable"});
  const receipt=value as Record<string,unknown>;
  if (receipt.status==="saved" && typeof receipt.saleId==="string" &&
    matchesPackingReceipt(receipt.packing,packing.selected,receipt.packingDeposit,packing.deposit) &&
    matchesPackingOrdinaryDeposit(receipt.deposit,packing.ordinaryDeposit))
    return sharedCheckoutRecovery({kind:"saved",saleId:receipt.saleId});
  if (receipt.status==="closed") return sharedCheckoutRecovery({kind:"closed"});
  if (!close && receipt.status==="unknown" && receipt.canClose===true)
    return sharedCheckoutRecovery({kind:"unknown"});
  return sharedCheckoutRecovery({kind:"unavailable"});
}
