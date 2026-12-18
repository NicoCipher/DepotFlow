import { MAX_TENDER_NAIRA, parseTenderNaira } from "./sale-tenders.ts";
import { allocateMultiTender, emptyMultiAmounts, type MultiPaymentInput } from "./multi-tenders.ts";

/**
 * Local review calculation only. This is not a credit writer: no checkout
 * may use it until a recovery-safe writer can save the whole receipt and
 * depot's separate liability. The cashier must explicitly confirm the change.
 */
export function previewCheckoutChangeOwed(input: MultiPaymentInput & {
  namedCustomer: boolean;
  changeStillOwed: boolean;
  saleTotal: number;
}) {
  if (!input.namedCustomer || !input.changeStillOwed ||
      !Number.isSafeInteger(input.saleTotal) || input.saleTotal <= 0 || input.saleTotal > MAX_TENDER_NAIRA ||
      Object.values(input.towardOldDebt).some(amount => amount !== "0")) return null;
  try {
    const totalReceived = input.methods.reduce((sum, method) =>
      sum + parseTenderNaira(input.received[method], method), 0);
    const changeOwed = totalReceived - input.saleTotal;
    const cash = parseTenderNaira(input.received.cash, "cash");
    // Only allocate returnable cash after the user confirms the owed change.
    // Do not silently turn a bank receipt into cash or old-debt payment.
    if (!input.methods.includes("cash") || totalReceived > MAX_TENDER_NAIRA ||
        changeOwed <= 0 || changeOwed > cash) return null;
    const amountsTowardSale = { ...input.received, cash: String(cash - changeOwed) };
    const saleTenders = allocateMultiTender(input.saleTotal, 0, {
      methods: input.methods, received: amountsTowardSale, towardOldDebt: emptyMultiAmounts(),
    });
    return {
      received: { ...input.received },
      totalReceived,
      salePaid: input.saleTotal,
      oldDebtPaid: 0,
      depositPaid: 0,
      changeOwed,
      saleTenders,
    };
  } catch {
    return null;
  }
}
