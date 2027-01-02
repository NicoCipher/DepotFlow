/**
 * A timed-out or lost Save response is NOT a new save attempt.
 * "Check Sale" only reconciles the original request ID under the database's
 * advisory lock and permanent non-save fence. It must not depend on today's
 * catalog, product metadata, old-debt preview, or empties checks being online.
 *
 * A normal financial Save still needs every required input to be valid.
 */
type SaleSaveReadiness = {
  pending: boolean;
  saveUncertain: boolean;
  ready: boolean;
  hasBusinessDate: boolean;
  reviewedTotalAvailable: boolean;
  emptiesValid: boolean;
  paidWithinTotal: boolean;
  paymentValid: boolean;
};

export function saleSaveBlocker(input: SaleSaveReadiness) {
  if (input.pending) return "pending" as const;
  if (input.saveUncertain) return null;
  if (!input.ready) return "catalogue" as const;
  if (!input.hasBusinessDate) return "date" as const;
  if (!input.reviewedTotalAvailable) return "drinks" as const;
  if (!input.emptiesValid) return "empties" as const;
  if (!input.paidWithinTotal) return "paid_total" as const;
  if (!input.paymentValid) return "payment" as const;
  return null;
}

export function blockSaleSaveAction(input: SaleSaveReadiness): boolean {
  return saleSaveBlocker(input) !== null;
}

/** Keep the Check Sale recovery screen accessible if the customer disappeared
 * from the refreshed catalogue after the original request was submitted. */
export function visibleSaleStep(input: {
  customerAvailable: boolean;
  saveUncertain: boolean;
  draftStep: "customer" | "drinks" | "check" | "quantity" | "empties" | "payment" | "review";
}): typeof input.draftStep {
  if (input.customerAvailable || (input.saveUncertain && input.draftStep === "review"))
    return input.draftStep;
  return "customer";
}

/** A depot records the previous payment under one method. Catch unsupported
 * allocations before the sale can lock itself for an uncertain write. */
export function previousDebtAllocationIssue(
  scope: "shop" | "depot",
  legs: readonly { oldDebtAmount: number }[] | null,
  mixedPreviousBalanceAvailable=false,
) {
  if (scope !== "depot" || mixedPreviousBalanceAvailable || !legs || legs.filter(leg => leg.oldDebtAmount > 0).length < 2) return null;
  return {
    target: "sale-split-payment" as const,
    message: "This checkout can only record one payment method for previous debt. If the customer used more than one, pause the sale and keep the actual amounts.",
  };
}
