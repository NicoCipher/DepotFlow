import { formatNaira } from "@/domain/products";
import { depositAgreementReceiptTerms, receiptEmptyPieces, type DepositReceiptPayment, type ReceiptEmpties } from "@/domain/deposit-receipt-payment";
import { CustomerIcon } from "./customer-icon";

export function DepositReceiptSummary({payment,voided=false,empties=[],formatAmount=formatNaira}:{
  payment:DepositReceiptPayment;voided?:boolean;empties?:ReceiptEmpties[];formatAmount?:(amount:number)=>string;
}) {
  const agreement=depositAgreementReceiptTerms(payment.deposit.agreement);
  return <section aria-label="Payment breakdown" className="overflow-hidden rounded-[1.65rem] border border-[var(--rule)] bg-[var(--surface)] shadow-sm">
    <div className="relative isolate overflow-hidden bg-[#073d32] px-5 py-[1.15rem] text-white sm:px-6">
      <svg aria-hidden="true" viewBox="0 0 120 120" fill="none" className="pointer-events-none absolute -right-2 -top-8 -z-10 size-40 text-[#a6d9b8]/22">
        <path d="M121 13C56 13 15 53 15 121M121 29C65 29 31 65 31 121M121 45C75 45 47 75 47 121M121 61C87 61 63 87 63 121" stroke="currentColor" strokeWidth="2.5" />
      </svg>
      <p className="text-[0.8125rem] font-semibold text-[#c4e7ce]">{voided?"Originally received":"Total received"}</p>
      <p className="mt-0.5 break-words text-[clamp(2.45rem,10vw,3rem)] font-extrabold leading-tight tracking-[-0.055em] tabular-nums">{formatAmount(payment.totalReceived)}</p>
    </div>
    <dl className="divide-y divide-[var(--rule)] px-4 py-1 text-sm sm:px-5">
      {[
        ["Drinks payment", payment.drinksPaid] as const,
        ...(payment.priorBalancePaid ? [["Previous balance payment", payment.priorBalancePaid] as const] : []),
        [voided ? "Original deposit" : "Refundable deposit", payment.deposit.amount] as const,
      ].map(([label, amount]) => <div key={label} className="flex items-baseline justify-between gap-3 py-2">
        <dt>{label}</dt><dd className="shrink-0 font-bold tabular-nums">{formatAmount(amount)}</dd>
      </div>)}
    </dl>
    {payment.drinksOwed > 0 && <p className="border-t border-[var(--rule)] px-4 py-2 text-xs text-[var(--review-muted)] sm:px-5">
      <strong className="tabular-nums">{formatAmount(payment.drinksOwed)}</strong> {voided ? "original drinks balance" : "still owed for these drinks"}
    </p>}
    <div className="border-t border-[var(--rule)] bg-[var(--surface-soft)] px-4 py-3 sm:px-5">
      {!voided && (empties.length===1
        ? <p className="mt-1 text-xs leading-relaxed text-[var(--review-muted)]">
          Covers <span className="font-bold text-[var(--foreground)]">{receiptEmptyPieces(empties[0])}</span> · {empties[0].drink}
        </p>
        : empties.length>1 && <details className="group mt-1">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
            Empties covered <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
          </summary>
          <ul className="grid gap-1.5 text-xs text-[var(--review-muted)]">
            {empties.map((row,index)=><li key={index}><strong>{receiptEmptyPieces(row)}</strong> · {row.drink}</li>)}
          </ul>
        </details>)}
      {agreement && <dl aria-label="Original deposit agreement" className="mt-2 grid gap-1 text-xs">
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><dt>Deposit pricing</dt><dd className="font-semibold">{agreement.pricing}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><dt>Refund agreement</dt><dd className="font-semibold">{agreement.refund}</dd></div>
      </dl>}
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--review-muted)]">Later refunds aren’t shown on this receipt.</p>
    </div>
  </section>;
}
