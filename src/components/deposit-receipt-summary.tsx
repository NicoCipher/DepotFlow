import { formatNaira } from "@/domain/products";
import type { DepositReceiptPayment } from "@/domain/deposit-receipt-payment";

export function DepositReceiptSummary({payment,voided=false}: {payment:DepositReceiptPayment;voided?:boolean}) {
  return <section aria-label="Payment breakdown" className="overflow-hidden rounded-[1.5rem] border border-[var(--rule)] bg-[var(--surface)] shadow-sm">
    <div className="bg-[var(--surface-soft)] px-5 py-4 sm:px-6">
      <p className="text-sm font-bold text-[var(--review-muted)]">{voided?"Originally received":"Total received"}</p>
      <p className="mt-1 break-words text-4xl font-extrabold leading-tight tracking-tight tabular-nums">{formatNaira(payment.totalReceived)}</p>
    </div>
    <dl className="divide-y divide-[var(--rule)] px-5 text-sm sm:px-6">
      <div className="flex justify-between gap-3 py-2.5"><dt>Paid for drinks</dt><dd className="font-bold tabular-nums">{formatNaira(payment.drinksPaid)}</dd></div>
      <div className="flex justify-between gap-3 py-2.5"><dt>Refundable deposit</dt><dd className="font-bold tabular-nums">{formatNaira(payment.deposit.amount)}</dd></div>
      <div className="flex justify-between gap-3 py-2.5"><dt>{voided?"Original drinks balance":"Drinks still owed"}</dt><dd className="font-bold tabular-nums">{formatNaira(payment.drinksOwed)}</dd></div>
    </dl>
    <p className="px-5 pt-1 pb-3 text-xs leading-relaxed text-[var(--review-muted)] sm:px-6">Deposit paid at checkout. Later refunds aren’t shown here.</p>
  </section>;
}
