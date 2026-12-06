import { formatNaira } from "@/domain/products";
import { receiptEmptyPieces, type DepositReceiptPayment, type ReceiptEmpties } from "@/domain/deposit-receipt-payment";
import { CustomerIcon } from "./customer-icon";

export function DepositReceiptSummary({payment,voided=false,empties=[]}:{
  payment:DepositReceiptPayment;voided?:boolean;empties?:ReceiptEmpties[];
}) {
  return <section aria-label="Payment breakdown" className="overflow-hidden rounded-[1.65rem] border border-[var(--rule)] bg-[var(--surface)] shadow-sm">
    <div className="relative isolate overflow-hidden bg-[#073d32] px-5 py-[1.15rem] text-white sm:px-6">
      <svg aria-hidden="true" viewBox="0 0 120 120" fill="none" className="pointer-events-none absolute -right-2 -top-8 -z-10 size-40 text-[#a6d9b8]/22">
        <path d="M121 13C56 13 15 53 15 121M121 29C65 29 31 65 31 121M121 45C75 45 47 75 47 121M121 61C87 61 63 87 63 121" stroke="currentColor" strokeWidth="2.5" />
      </svg>
      <p className="text-[0.8125rem] font-semibold text-[#c4e7ce]">{voided?"Originally received":"Total received"}</p>
      <p className="mt-0.5 break-words text-[clamp(2.45rem,10vw,3rem)] font-extrabold leading-tight tracking-[-0.055em] tabular-nums">{formatNaira(payment.totalReceived)}</p>
    </div>
    <dl className="grid grid-cols-2 divide-x divide-[var(--rule)] px-1 py-3 sm:px-2">
      <div className="min-w-0 px-4"><dt className="text-xs text-[var(--review-muted)]">Paid for drinks</dt><dd className="mt-0.5 break-words text-base font-extrabold tabular-nums">{formatNaira(payment.drinksPaid)}</dd></div>
      <div className="min-w-0 px-4"><dt className="text-xs text-[var(--review-muted)]">{voided?"Original drinks balance":"Still owed for drinks"}</dt><dd className="mt-0.5 break-words text-base font-extrabold tabular-nums">{formatNaira(payment.drinksOwed)}</dd></div>
    </dl>
    {payment.priorBalancePaid&&<div className="flex justify-between border-t border-[var(--rule)] px-5 py-2.5 text-sm"><span>Paid toward previous balance</span><strong className="tabular-nums">{formatNaira(payment.priorBalancePaid)}</strong></div>}
    <div className="relative border-t-2 border-dashed border-[var(--rule)] bg-[var(--surface-soft)] px-5 pt-3.5 pb-4 sm:px-6">
      <span aria-hidden="true" className="absolute -left-2.5 -top-2.5 size-5 rounded-full border border-[var(--rule)] bg-background" />
      <span aria-hidden="true" className="absolute -right-2.5 -top-2.5 size-5 rounded-full border border-[var(--rule)] bg-background" />
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="flex items-center gap-2 text-sm font-extrabold"><CustomerIcon name="return" className="size-4 shrink-0 text-[var(--identity-accent)]" /> {voided?"Original deposit":"Refundable deposit"}</p>
        <p className="break-words text-xl font-extrabold tracking-tight tabular-nums">{formatNaira(payment.deposit.amount)}</p>
      </div>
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
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--review-muted)]">Later refunds aren’t shown on this receipt.</p>
    </div>
  </section>;
}
