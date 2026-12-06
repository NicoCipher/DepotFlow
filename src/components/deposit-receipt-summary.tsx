import { formatNaira } from "@/domain/products";
import type { DepositReceiptPayment } from "@/domain/deposit-receipt-payment";
import { methodLabel } from "@/lib/receipts";

export function DepositReceiptSummary({payment}: {payment:DepositReceiptPayment}) {
  return <section aria-label="Payment breakdown" className="rounded-2xl border border-[var(--rule)] bg-[var(--surface-soft)] p-4 sm:p-5">
    <p className="text-sm font-bold text-[var(--review-muted)]">Total received</p>
    <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums">{formatNaira(payment.totalReceived)}</p>
    <dl className="mt-3 grid gap-2 border-t border-[var(--rule)] pt-3 text-sm">
      <div className="flex justify-between gap-3"><dt>Drinks total</dt><dd className="font-bold tabular-nums">{formatNaira(payment.drinksTotal)}</dd></div>
      <div className="flex justify-between gap-3"><dt>Paid for drinks</dt><dd className="font-bold tabular-nums">{formatNaira(payment.drinksPaid)}</dd></div>
      <div className="flex justify-between gap-3"><dt>Refundable deposit <span className="block text-xs text-[var(--review-muted)]">{methodLabel(payment.deposit.method)}</span></dt>
        <dd className="font-bold tabular-nums">{formatNaira(payment.deposit.amount)}</dd></div>
      <div className="flex justify-between gap-3"><dt>Drinks still owed</dt><dd className="font-bold tabular-nums">{formatNaira(payment.drinksOwed)}</dd></div>
    </dl>
    <p className="mt-3 text-xs leading-relaxed text-[var(--review-muted)]">This shows the deposit paid at checkout, not any later refund.</p>
  </section>;
}
