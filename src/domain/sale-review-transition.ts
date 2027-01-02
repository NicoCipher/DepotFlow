import { updateActiveSale, type SaleDrafts } from "./sale-drafts.ts";
import { checkoutExtraEmptiesCombinationIssue } from "./checkout-extra-empties-draft.ts";
import { sameSaleDepositAgreement } from "./sale-deposit-quote.ts";
import { returnedCashChange } from "./sale-payment.ts";
import type { SaleDraft } from "./sale-builder.ts";

export type ReviewedSaleDraft = Pick<SaleDraft, "lines" | "businessDate"> & {
  returnedCashSaleTotal?: number;
};

/**
 * A Review response must only advance the EXACT payment and empties that
 * initiated the request. Another tab or a pending amount edit may have
 * changed the stored draft while the server was checking prices and debt.
 * Do not silently attach a refreshed snapshot to different money/returns.
 */
export function transitionSaleToReview(
  current: SaleDrafts,
  expectedId: string | null,
  expectedDraft: SaleDraft,
  reviewed: ReviewedSaleDraft,
  newId: string,
): SaleDrafts {
  const stored = current.active?.draft;
  const original = expectedDraft;
  if (!stored || !current.active || current.active.id !== expectedId ||
      stored.step !== "payment" ||
      stored.customerId !== original.customerId ||
      stored.paid !== original.paid ||
      stored.oldDebtPaid !== original.oldDebtPaid ||
      stored.paymentMode !== original.paymentMode ||
      stored.paymentMethod !== original.paymentMethod ||
      stored.splitCash !== original.splitCash ||
      stored.splitTransfer !== original.splitTransfer ||
      stored.splitCashToSale !== original.splitCashToSale ||
      JSON.stringify(stored.multiMethods) !== JSON.stringify(original.multiMethods) ||
      JSON.stringify(stored.multiReceived) !== JSON.stringify(original.multiReceived) ||
      JSON.stringify(stored.multiOldDebt) !== JSON.stringify(original.multiOldDebt) ||
      stored.optionalDepositKey !== original.optionalDepositKey ||
      !sameSaleDepositAgreement(stored.depositAgreement, original.depositAgreement) ||
      stored.oweEmptiesKey !== original.oweEmptiesKey ||
      JSON.stringify(stored.issuedCrate) !== JSON.stringify(original.issuedCrate) ||
      JSON.stringify(stored.bareCrates) !== JSON.stringify(original.bareCrates) ||
      JSON.stringify(stored.extraEmpties) !== JSON.stringify(original.extraEmpties) ||
      stored.businessDate !== original.businessDate ||
      JSON.stringify(stored.lines) !== JSON.stringify(original.lines) ||
      JSON.stringify(stored.emptiesV2) !== JSON.stringify(original.emptiesV2)) {
    throw new Error(
      "This sale changed while Review was checking. Your unfinished sale is safe. Check the payment and tap Review again.",
    );
  }
  const combinationIssue = checkoutExtraEmptiesCombinationIssue(stored);
  if (combinationIssue) throw new Error(combinationIssue.message);
  if (stored.bareCrates===null || (stored.bareCrates!==undefined && reviewed.returnedCashSaleTotal!==undefined))
    throw new Error("Check the extra empty crates before reviewing the payment.");
  const cashChange = reviewed.returnedCashSaleTotal === undefined ? null : returnedCashChange({
    method: stored.paymentMethod, mode: stored.paymentMode, amount: stored.paid,
    saleTotal: reviewed.returnedCashSaleTotal, oldDebtPaid: stored.oldDebtPaid,
    depositState: stored.optionalDepositKey === undefined && stored.depositAgreement === undefined ? "none" : "blocked",
  });
  if (reviewed.returnedCashSaleTotal !== undefined && !cashChange)
    throw new Error("Check the cash received before reviewing this sale.");
  return updateActiveSale(current, expectedId, {
    lines: reviewed.lines,
    businessDate: reviewed.businessDate,
    step: "review",
    ...(cashChange ? { paid: String(cashChange.salePaid) } : {}),
  }, newId);
}
