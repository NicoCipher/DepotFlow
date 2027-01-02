import { methodLabel } from "@/lib/receipts";
import { formatNaira } from "@/domain/products";
import type { AccountReceipt } from "@/domain/account-receipt";
import { CustomerIcon } from "./customer-icon";

export function AccountReceiptSummary({ account, voided = false, formatAmount = formatNaira }: {
  account: AccountReceipt;
  voided?: boolean;
  formatAmount?: (amount: number) => string;
}) {
  return (
    <section aria-label="Customer account at this sale" className="overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--surface)]">
      <div className="px-4 py-3.5 sm:px-5">
        <h2 className="mb-2 text-sm font-extrabold">Customer account</h2>
        <dl className="divide-y divide-[var(--rule)] text-sm">
          {[
            ["Previous balance (B/D)", formatAmount(account.bd)],
            ["This sale", formatAmount(account.saleTotal)],
            ["Payment received", account.collected ? "−" + formatAmount(account.collected) : formatAmount(0)],
          ].map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-2 py-1.5">
              <dt>{label}</dt>
              <dd className="shrink-0 font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-[#073d32] px-4 py-3 text-white sm:px-5">
        <span className="text-sm font-semibold text-[#c4e7ce]">{voided ? "Original balance (C/D)" : "Balance after this sale (C/D)"}</span>
        <strong className="break-words text-2xl font-extrabold tabular-nums">{formatAmount(account.cd)}</strong>
      </div>
      <details className="group px-4 sm:px-5">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
          {account.paidOld ? "How payment was applied" : "About this balance"}
          <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
        </summary>
        {account.paidOld > 0 && <dl className="space-y-1 pb-2 text-sm">
          <div className="flex justify-between gap-2"><dt>Paid toward previous balance</dt><dd className="font-semibold">{formatAmount(account.paidOld)}</dd></div>
          <div className="flex justify-between gap-2"><dt>Paid toward this sale</dt><dd className="font-semibold">{formatAmount(account.paidSale)}</dd></div>
        </dl>}
        {account.oldDebtTenders ? <dl className="space-y-1 pb-2 text-sm" aria-label="Previous-balance payment methods">
          {account.oldDebtTenders.map(tender=><div key={tender.method} className="flex justify-between gap-2">
            <dt>Previous balance · {methodLabel(tender.method)}</dt>
            <dd className="font-semibold">{formatAmount(tender.amount)}</dd>
          </div>)}
        </dl> : account.oldDebtMethod && <p className="pb-2 text-xs">Previous balance paid by {methodLabel(account.oldDebtMethod)}.</p>}
        {account.debtPaymentReference && <p className="pb-2 text-xs">Previous-balance payment receipt: {account.debtPaymentReference}</p>}
        <p className="pb-3 text-xs text-[var(--review-muted)]">This shows the balance when the sale was recorded, not today’s balance.</p>
      </details>
    </section>
  );
}
