import { ReceiptDrinksTable } from "@/components/receipt-drinks-table";
import { AccountReceiptSummary } from "@/components/account-receipt-summary";
import { createClient } from "@/lib/supabase/server";
import { formatSaleTicketNaira, saleTicketRoundingNote } from "@/domain/sale-ticket-money";
import { formatNaira } from "@/domain/products";
import { formatBusinessDate, formatStoredQuantity } from "@/domain/sales";
import { methodLabel } from "@/lib/receipts";
import { CustomerIcon } from "@/components/customer-icon";
import { DepositReceiptSummary } from "@/components/deposit-receipt-summary";
import { readDepositReceiptPayment, readReceiptEmpties } from "@/domain/deposit-receipt-payment";
import { readDepositDrinkTenders, receiptItemsMatchTotal } from "@/domain/deposit-receipt-tenders";
import { readAccountReceipt, readCheckoutAccountReceipt } from "@/domain/account-receipt";
import { readMixedPreviousBalanceReceiptTenders } from "@/domain/mixed-previous-balance-receipt";

import { readReceiptRounding } from "@/domain/receipt-rounding";

export const dynamic = "force-dynamic";
export const metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

type PublicBusiness = {
  name?: string;
  address?: string;
  phone?: string;
};

type PublicReceiptItem = {
  name: string;
  total_bottles: number;
  bottles_per_crate: number;
  whole_crates: number;
  amount: number;
  looseRetailPricing?: unknown;
};

type ReceiptTender = {
  method: "cash" | "transfer" | "pos";
  amount: number;
  saleAmount: number;
  oldDebtAmount: number;
};

type PublicReceipt = {
  number: string;
  amount: number;
  date: string;
  customer: string;
  customer_snapshot_source?: "captured" | "legacy_backfill";
  status: string;
  kind: string;
  method?: string;
  total?: number | null;
  balance?: number;
  account?: unknown;
  pricing?: unknown;
  refundable_deposit?: unknown;
  business_snapshot?: boolean;
  business?: PublicBusiness | null;
  items?: PublicReceiptItem[];
  tenders?: ReceiptTender[];
};

export default async function VerifyPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let result: PublicReceipt | null = null;

  if (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      token,
    )
  ) {
    const db = await createClient();
    const { data, error } = await db.rpc("verify_receipt", { p_token: token });
    if (error)
      throw new Error("Verification is temporarily unavailable. Try again.");
    result = data as PublicReceipt | null;
  }

  if (!result) {
    return (
      <div className="mx-auto w-full max-w-xl space-y-5">
        <header>
          <p className="text-sm font-semibold uppercase tracking-wide text-emerald-800">
            DepotFlow verification
          </p>
          <h1>Check a Receipt</h1>
        </header>
        <section className="rounded-xl border border-stone-200 bg-white p-5">
          <h2 className="text-lg font-semibold">Receipt not found</h2>
          <p className="mt-2 text-stone-600">
            Check the receipt link or scan the original code again.
          </p>
        </section>
      </div>
    );
  }

  const isSale = result.kind === "sale" || result.kind === "sale payment";
  const formatAmount = isSale ? formatSaleTicketNaira : formatNaira;
  const items = Array.isArray(result.items) ? result.items : [];
  const rounding = result.kind === "sale" ? readReceiptRounding(result.pricing, items.map(item=>item?.amount), result.total) : null;
  if (result.pricing != null && !rounding) throw new Error("Could not verify the saved sale rounding.");
  const showWholeNairaNote = isSale && (items.some(item => !Number.isInteger(item.amount)) ||
    (rounding != null && !Number.isInteger(rounding.adjustmentKobo / 100)));
  const note = showWholeNairaNote ? <p className="px-4 text-xs text-[var(--review-muted)]">{saleTicketRoundingNote}</p> : null;
  const roundingRow = rounding?.adjustmentKobo ? (
    <dl className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
      <dt className="text-[var(--review-muted)]">Rounding</dt>
      <dd className="font-semibold tabular-nums">+{formatSaleTicketNaira(rounding.adjustmentKobo / 100)}</dd>
    </dl>
  ) : null;
  const business = result.business ?? null;
  const hasBalance = typeof result.balance === "number";
  const legacyCustomer =
    result.customer_snapshot_source === "legacy_backfill";
  const hasBusinessSnapshot =
    result.business_snapshot ?? Boolean(business?.name);
  const account = isSale ? readAccountReceipt(result.account) : null;
  const tenantAccount=readCheckoutAccountReceipt(result.account,result.total,result.amount);
  const claimsMixedOld = result.account !== null && typeof result.account === "object" &&
    "oldDebtMethod" in result.account && result.account.oldDebtMethod === "mixed";
  const mixedOld = tenantAccount?.oldDebtMethod === "mixed"
    ? readMixedPreviousBalanceReceiptTenders(result.tenders,tenantAccount,result.method) : null;
  if ((account?.oldDebtMethod&&!tenantAccount) || (claimsMixedOld&&!mixedOld))
    throw new Error("Could not verify the previous-balance payment.");
  const depositPayment=readDepositReceiptPayment({
    total:result.total,paid:result.amount,balance:result.balance,deposit:result.refundable_deposit,priorBalancePaid:tenantAccount?.paidOld,
  });
  const drinkTenders=depositPayment && result.method==="mixed"
    ? mixedOld?.drinks ?? readDepositDrinkTenders(result.tenders,depositPayment.drinksPaid) : null;
  if (result.refundable_deposit!=null && (!depositPayment || result.kind!=="sale" || (result.account!=null&&!tenantAccount) ||
    (!rounding && !receiptItemsMatchTotal(items.map(item=>item?.amount),depositPayment.drinksTotal)) ||
    (result.method==="mixed"&&!drinkTenders)))
    throw new Error("Could not verify the saved deposit.");
  if (depositPayment) {
    const isValid=result.status==="valid";
    return (
      <main className="mx-auto w-full max-w-lg space-y-3 pb-8">
        <header className="flex flex-wrap items-start justify-between gap-2.5 px-0.5 pb-1">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight">Sale receipt</h1>
            <p className="mt-1 break-words text-sm font-semibold">{hasBusinessSnapshot&&business?.name?business.name:"Depot details not saved"}</p>
            <p className="mt-0.5 text-xs text-[var(--review-muted)]">{formatBusinessDate(result.date)}</p>
          </div>
          <p className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${isValid?"depot-identity-icon":"bg-red-100 text-red-900"}`}>
            <CustomerIcon name={isValid?"check":"attention"} className="size-4" />
            {isValid?"Verified":"Voided"}
          </p>
        </header>
        {!isValid&&<p className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-950">This receipt was voided. The amounts below are from the original checkout.</p>}
        <DepositReceiptSummary formatAmount={formatAmount} payment={depositPayment} voided={!isValid} empties={readReceiptEmpties(result.refundable_deposit)} />
        {tenantAccount&&<AccountReceiptSummary formatAmount={formatAmount} account={tenantAccount} voided={!isValid} />}
        <ReceiptDrinksTable formatAmount={formatAmount} items={items} total={tenantAccount?undefined:depositPayment.drinksTotal} compact />
        {roundingRow}
        {note}
        {drinkTenders&&<section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 py-3 sm:px-5" aria-label="Split payment for drinks">
          <h2 className="text-sm font-extrabold">How drinks were paid</h2>
          <dl className="mt-1.5 divide-y divide-[var(--rule)] text-sm">
            {drinkTenders.map(tender=><div key={tender.method} className="flex justify-between gap-3 py-1.5">
              <dt>{methodLabel(tender.method)}</dt><dd className="font-bold tabular-nums">{formatAmount(tender.amount)}</dd>
            </div>)}
          </dl>
          <p className="pt-1 text-xs text-[var(--review-muted)]">Deposit paid separately by {methodLabel(depositPayment.deposit.method)}.</p>
        </section>}
        <details className="group rounded-2xl border border-[var(--rule)] px-4 py-1 sm:px-5">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
            Receipt details <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
          </summary>
          <dl className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] py-1 text-sm">
            {[
              ["Customer",result.customer],
              ["Receipt number",result.number],
              ...(!drinkTenders?[["Drinks paid by",result.method?methodLabel(result.method):"Not recorded"],
                ["Deposit paid by",methodLabel(depositPayment.deposit.method)]]:[]),
              ...(business?.address?[["Depot address",business.address]]:[]),
              ...(business?.phone?[["Depot phone",business.phone]]:[]),
            ].map(([label,value])=>(
              <div key={label} className="flex justify-between gap-3 py-2">
                <dt className="text-[var(--review-muted)]">{label}</dt>
                <dd className="max-w-[60%] whitespace-pre-line break-words text-right font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      </main>
    );
  }

  const amountCollected = account ? account.collected : result.amount;
  // RPC-provided amounts are trusted only after validating the exact total.
  const tenderRows = Array.isArray(result.tenders) ? result.tenders : [];
  const tenderTotal = tenantAccount ? tenantAccount.paidSale : amountCollected;
  const legacyValidTenders = tenderRows.length >= 2 && tenderRows.length <= 3 &&
    new Set(tenderRows.map((t) => t.method)).size === tenderRows.length &&
    tenderRows.every((t) => ["cash", "transfer", "pos"].includes(t.method) &&
      [t.amount,t.saleAmount,t.oldDebtAmount].every((n) =>
        Number.isSafeInteger(n) && n >= 0) &&
      t.amount > 0 && t.amount === t.saleAmount + t.oldDebtAmount &&
      (!tenantAccount||t.oldDebtAmount===0) &&
      (result.kind!=="payment" || t.saleAmount===0)) &&
    tenderRows.reduce((sum,t) => sum+t.amount,0) === tenderTotal;
  const shownTenderRows = mixedOld ? mixedOld.drinks : tenderRows;
  const validTenders = mixedOld ? mixedOld.drinks.length >= 2 : legacyValidTenders;
  if (result.method === "mixed" && !validTenders)
    throw new Error("Could not verify the saved payment breakdown.");

  const ordinarySale = result.kind === "sale" && result.account == null &&
    typeof result.total === "number" && Number.isSafeInteger(result.total) &&
    typeof result.balance === "number" && Number.isSafeInteger(result.balance) &&
    Number.isSafeInteger(result.amount) && result.amount >= 0 && result.balance >= 0 &&
    result.amount + result.balance === result.total
    ? { total: result.total, paid: result.amount, balance: result.balance } : null;

  if (account || ordinarySale) {
    const isValid = result.status === "valid";
    return (
      <main className="mx-auto w-full max-w-lg space-y-3 pb-8">
        <header className="flex flex-wrap items-start justify-between gap-2.5 px-0.5 pb-1">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight">Sale receipt</h1>
            <p className="mt-1 break-words text-sm font-semibold">{hasBusinessSnapshot && business?.name ? business.name : "Depot details not saved"}</p>
            <p className="mt-0.5 text-xs text-[var(--review-muted)]">{formatBusinessDate(result.date)}</p>
          </div>
          <p className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${isValid ? "depot-identity-icon" : "bg-red-100 text-red-900"}`}>
            <CustomerIcon name={isValid ? "check" : "attention"} className="size-4" />
            {isValid ? "Verified" : "Voided receipt"}
          </p>
        </header>
        {!isValid && <p className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-950">This receipt was voided. Do not treat it as a valid payment.</p>}
        {account && <AccountReceiptSummary formatAmount={formatAmount} account={account} voided={!isValid} />}
        {ordinarySale && <section aria-label="Payment breakdown" className="overflow-hidden rounded-[1.65rem] border border-[var(--rule)] bg-[var(--surface)] shadow-sm">
          <div className="bg-[#073d32] px-5 py-[1.15rem] text-white sm:px-6">
            <p className="text-[0.8125rem] font-semibold text-[#c4e7ce]">{isValid ? "Total received" : "Originally received"}</p>
            <p className="mt-0.5 break-words text-[clamp(2.45rem,10vw,3rem)] font-extrabold leading-tight tracking-tight tabular-nums">{formatAmount(ordinarySale.paid)}</p>
          </div>
          <dl className="grid grid-cols-2 divide-x divide-[var(--rule)] px-1 py-3 sm:px-2">
            <div className="min-w-0 px-4"><dt className="text-xs text-[var(--review-muted)]">Drinks total</dt><dd className="mt-0.5 break-words text-base font-extrabold tabular-nums">{formatAmount(ordinarySale.total)}</dd></div>
            <div className="min-w-0 px-4"><dt className="text-xs text-[var(--review-muted)]">{isValid ? "Still owed for drinks" : "Original drinks balance"}</dt><dd className="mt-0.5 break-words text-base font-extrabold tabular-nums">{formatAmount(ordinarySale.balance)}</dd></div>
          </dl>
        </section>}
        {items.length > 0 && <ReceiptDrinksTable formatAmount={formatAmount} items={items} compact />}
        {roundingRow}
        {note}
        {validTenders && <section aria-label="Verified payment methods" className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 py-3 sm:px-5">
          <h2 className="text-sm font-extrabold">{tenantAccount?"How drinks were paid":"How the customer paid"}</h2>
          <dl className="mt-1.5 divide-y divide-[var(--rule)] text-sm">
            {shownTenderRows.map(tender => <div key={tender.method} className="flex justify-between gap-3 py-1.5">
              <dt>{methodLabel(tender.method)}</dt><dd className="font-bold tabular-nums">{formatAmount(tender.amount)}</dd>
            </div>)}
          </dl>
        </section>}
        <details className="group rounded-2xl border border-[var(--rule)] px-4 py-1 sm:px-5">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
            Receipt details <CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
          </summary>
          <dl className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] py-1 text-sm">
            {[
              ["Customer", result.customer],
              ["Receipt number", result.number],
              ...(!validTenders && tenderTotal > 0 ? [[tenantAccount?"Drinks paid by":"Paid by", result.method ? methodLabel(result.method) : "Not recorded"]] : []),
              ...(hasBusinessSnapshot && business?.address ? [["Depot address", business.address]] : []),
              ...(hasBusinessSnapshot && business?.phone ? [["Depot phone", business.phone]] : []),
            ].map(([label, value]) => <div key={label} className="flex justify-between gap-3 py-2">
              <dt className="text-[var(--review-muted)]">{label}</dt>
              <dd className="max-w-[60%] whitespace-pre-line break-words text-right font-semibold">{value}</dd>
            </div>)}
          </dl>
          {legacyCustomer && <p className="pb-2 text-xs">On this older receipt, the customer name was saved during a records update.</p>}
        </details>
      </main>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-5">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-800">
          DepotFlow verification
        </p>
        <h1>{isSale ? "Sale Receipt" : "Balance Payment Receipt"}</h1>
        <p className="mt-1 text-stone-600">{result.number}</p>
        {amountCollected === 0 && <p className="mt-1 text-sm font-semibold text-amber-900">Sale recorded · payment pending</p>}
      </header>

      {hasBusinessSnapshot && business?.name ? (
        <section aria-label="Business details" className="space-y-1">
          <h2 className="text-2xl font-bold">{business.name}</h2>
          {business.address && (
            <p className="whitespace-pre-line text-stone-700">
              {business.address}
            </p>
          )}
          {business.phone && <p>{business.phone}</p>}
        </section>
      ) : (
        <section className="rounded-xl border border-stone-200 bg-stone-50 p-4">
          <p className="font-semibold">Business details not saved</p>
          <p className="mt-1 text-sm text-stone-600">
            Business details were not set when this receipt was saved. DepotFlow
            does not replace them later with the shop&apos;s current details.
          </p>
        </section>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
        <p
          className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${
            result.status === "valid"
              ? "bg-emerald-100 text-emerald-900"
              : "bg-red-100 text-red-900"
          }`}
        >
          {result.status === "valid"
            ? "Verified"
            : "Voided receipt"}
        </p>
        {isSale && items.length > 0 && (
          <ul className="mt-5 divide-y divide-stone-200">
            {items.map((item, index) => (
              <li
                key={`${item.name}-${index}`}
                className="flex justify-between gap-4 py-4"
              >
                <div className="min-w-0">
                  <p className="break-words font-semibold">{item.name}</p>
                  <p className="text-sm text-stone-600">
                    {formatStoredQuantity(item)}
                  </p>
                </div>
                <p className="shrink-0 font-semibold">
                  {formatAmount(item.amount)}
                </p>
              </li>
            ))}
          </ul>
        )}

        {roundingRow}
        {note}
        {isSale && typeof result.total === "number" && (
          <p className="mt-5 flex justify-between font-semibold">
            <span>Sale total</span>
            <span>{formatAmount(result.total)}</span>
          </p>
        )}

          <div className="mt-5 rounded-xl bg-emerald-50 p-4">
            <p className="text-sm text-emerald-900">{result.amount === 0 ? "No payment recorded" : "Amount received"}</p>
            <p className="text-3xl font-bold text-emerald-950">
              {formatAmount(result.amount)}
            </p>
          </div>

        {validTenders && (
          <section aria-label="Verified payment methods" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <h2 className="font-bold text-emerald-950">How the customer paid</h2>
            <dl className="mt-2 divide-y divide-emerald-100 text-sm">
              {shownTenderRows.map((t) => (
                <div key={t.method} className="flex justify-between gap-4 py-2">
                  <dt>{methodLabel(t.method)}</dt>
                  <dd className="font-bold tabular-nums">{formatAmount(t.amount)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <dl className="mt-5 divide-y divide-stone-100">
          {[
            ["Customer", result.customer],
            ["Business date", formatBusinessDate(result.date)],
            ...(!validTenders && amountCollected > 0 ? [["Paid by", result.method ? methodLabel(result.method) : "Not recorded"]] : []),
            ...(hasBalance
              ? [
                  [
                    isSale ? "Balance on this sale" : "Customer balance after",
                    formatAmount(result.balance ?? 0),
                  ],
                ]
              : []),
          ].map(([label, value]) => (
            <div
              key={label}
              className="flex justify-between gap-4 py-3 text-sm"
            >
              <dt className="text-stone-600">{label}</dt>
              <dd className="max-w-[65%] break-words text-right font-semibold">
                {value}
              </dd>
            </div>
          ))}
        </dl>

        {legacyCustomer && (
          <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            This older receipt predates customer-name snapshots. The displayed
            name was frozen from the customer record during the upgrade and will
            no longer change if the customer is renamed.
          </p>
        )}
      </section>

      <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="font-semibold text-emerald-950">
          Verified against DepotFlow&apos;s saved record
        </p>
        <p className="mt-1 text-sm text-emerald-900">
          Saved money, item, date, payment and status details are verified.
          Identity details marked as older snapshots are shown honestly rather
          than replaced with current records.
        </p>
      </section>
    </div>
  );
}
