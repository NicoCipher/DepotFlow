import Link from "next/link";
import { formatNaira } from "@/domain/products";
import { methodLabel } from "@/lib/receipts";
import { recordListView } from "@/domain/record-list";
import type { CustomerRecord } from "@/domain/records";

function recordTime(value: string) {
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos", hour: "numeric", minute: "2-digit",
  }).format(new Date(value));
}

function KindIcon({ kind }: { kind: CustomerRecord["kind"] }) {
  return (
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round">
      {kind === "sale" ? <><path d="M7 3h10l2 2v16l-3-2-4 2-4-2-3 2V5z"/><path d="M9 9h6M9 13h6"/></>
      : kind === "payment" ? <><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h2"/></>
      : kind === "empties" ? <>
        <path d="M19 8a3.5 3.5 0 0 0-3.5-3.5H6M9 1.5l-3 3 3 3"/>
        <path d="M4 11h16l-1.5 9H5.5L4 11ZM8 15.5v1M12 15.5v1M16 15.5v1"/>
      </>
      : <><path d="M7 3h10v18H7zM10 8h4M10 12h4M10 16h2"/></>}
    </svg>
  );
}

function Amount({ amount, label, voided, compact }: { amount: number; label: string; voided: boolean; compact: boolean }) {
  return (
    <div className="shrink-0 text-right">
      <p className={`whitespace-nowrap text-[18px] font-extrabold leading-6 tracking-tight tabular-nums sm:text-xl ${voided ? "text-red-800" : "text-stone-950"}`}>
        {formatNaira(amount)}
      </p>
      <p className={compact ? "sr-only" : "text-[10px] font-semibold leading-4 text-stone-500"}>{label}</p>
    </div>
  );
}

function RecordSummary({ item, note, view }: { item: CustomerRecord; note?: string; view: ReturnType<typeof recordListView> }) {
  if (view.combined) {
    return (
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] leading-5 text-stone-600 sm:text-sm">
        {view.combinedDrinksPaid ? <span><b className="font-semibold text-stone-700">Drinks paid</b> {formatNaira(item.received)}</span> : <>
          <span><b className="font-semibold text-stone-700">Sale</b> {formatNaira(item.sale_total)}</span>
          <span><b className="font-semibold text-stone-700">Paid on sale</b> {formatNaira(item.received)}</span>
        </>}
        <span><b className="font-semibold text-stone-700">Old debt paid</b> {formatNaira(item.old_debt_paid)}</span>
        {item.old_debt_tenders&&<span className="basis-full text-xs">Old debt: {item.old_debt_tenders.map(
          tender=>methodLabel(tender.method)+" "+formatNaira(tender.amount)).join(" · ")}</span>}
        {item.method && <span className="font-semibold text-emerald-800">{methodLabel(item.method)}</span>}
      </div>
    );
  }

  if (view.sale) {
    return (
      <div className="text-[13px] leading-5 text-stone-600 sm:text-sm">
        <span>
          {item.received > 0
            ? `${view.voided ? "Historical payment" : "Paid at sale"} ${formatNaira(item.received)}${item.method ? ` · ${methodLabel(item.method)}` : ""}`
            : "No payment at sale"}
          {item.remaining > 0 && !view.voided ? ` · ${formatNaira(item.remaining)} owed after sale` : ""}
        </span>
        {view.linkedPaymentVoided && (
          <span className="mt-1 block font-semibold text-red-800">
            Old-debt payment voided. Check its separate receipt.
          </span>
        )}
      </div>
    );
  }

  if (view.payment) {
    return (
      <p className="text-[13px] leading-5 text-stone-600 sm:text-sm">
        {view.voided ? "Voided receipt" : item.old_debt_tenders
          ? item.old_debt_tenders.map(tender=>methodLabel(tender.method)+" "+formatNaira(tender.amount)).join(" · ")
          : methodLabel(item.method ?? "not_recorded")}
        {" · "}Balance after: {formatNaira(item.remaining)}
        {view.paymentDuringSale ? " · During purchase" : ""}
      </p>
    );
  }

  if (view.empties) {
    if(note)return <p className="text-sm text-[var(--review-muted)]">{note}</p>;
    const returned = item.crates > 0 || item.bottles > 0;
    const collected = item.held_crates > 0 || item.held_bottles > 0;
    return (
      <p className="text-[13px] leading-5 text-stone-600 sm:text-sm">
        {returned && `Returned: ${item.crates} crates · ${item.bottles} bottles`}
        {returned && collected ? " · " : ""}
        {collected && `Customer collected: ${item.held_crates} held crates · ${item.held_bottles} held bottles`}
      </p>
    );
  }

  return (
    <p className="text-[13px] leading-5 text-stone-600 sm:text-sm">
      {item.crates || item.bottles
        ? `Starting empties: ${item.crates} crates · ${item.bottles} bottles`
        : "Balance brought forward"}
    </p>
  );
}

export function RecordHistoryRow({ item, navigable = true, combinedAmountLabel, linkedCustomerName, detailHref, recordNote, completeSets }: { item: CustomerRecord; navigable?: boolean; combinedAmountLabel?: string; linkedCustomerName?: string; detailHref?: string; recordNote?: string; completeSets?: number }) {
  const view = recordListView(item);
  const badge = view.tone === "danger" ? "bg-red-50 text-red-800"
    : view.tone === "warning" ? "bg-amber-50 text-amber-900"
    : view.tone === "success" ? "bg-emerald-50 text-emerald-800"
    : "bg-stone-100 text-stone-600";
  const iconColor = view.voided || view.linkedPaymentVoided ? "bg-red-50 text-red-800"
    : item.kind === "payment" ? "bg-emerald-50 text-emerald-800"
    : item.kind === "sale" ? "bg-sky-50 text-sky-800"
    : item.kind === "empties" ? "bg-amber-50 text-amber-900"
    : "bg-violet-50 text-violet-800";
  const href = detailHref ?? (item.kind === "opening" ? `/records/opening/${item.id}` : item.detail);

  const compactMethod = item.method === "transfer" ? "Transfer" : item.method === "mixed" ? "Split payment"
    : item.method && item.method !== "not_recorded" ? methodLabel(item.method) : null;
  const showSets = view.empties && typeof completeSets === "number" && completeSets > 0;
  const compact = showSets || view.compactPaidSale || view.compactUnpaidSale || view.compactDebtPayment;
  const cardPadding = compact ? "px-3 py-2.5 sm:px-5 sm:py-3" : "px-3 py-2.5 sm:px-5 sm:py-4";

  const content = (<>
        <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-3 sm:grid-cols-[2.5rem_minmax(0,1fr)]">
          <span className={`grid size-9 place-items-center rounded-xl sm:size-10 ${iconColor}`}>
            <KindIcon kind={item.kind}/>
          </span>
          <div className="min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 text-[11px] font-extrabold uppercase tracking-[.09em] leading-4 text-stone-500">
                {view.label}
              </span>
              <time dateTime={item.created_at} className="shrink-0 text-[11px] font-medium tabular-nums text-stone-500">
                {recordTime(item.created_at)}
              </time>
            </div>
            <div className="mt-0.5 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
              <div className="min-w-0">
                <p className="break-words text-[15px] font-extrabold leading-5 text-stone-950 sm:text-base">
                  {linkedCustomerName || item.customer_name}
                </p>
                {linkedCustomerName && <p className="mt-0.5 text-xs text-stone-600">Linked after sale</p>}
                {item.business_name && item.business_name !== item.customer_name &&
                  <p className="mt-0.5 truncate text-xs leading-4 text-stone-500">{item.business_name}</p>}
              </div>
              {view.money !== null &&
                <Amount amount={view.money} label={view.combined && combinedAmountLabel ? combinedAmountLabel : view.moneyLabel} voided={view.voided} compact={compact}/>}
              {showSets && <span className="text-right text-[13px] font-semibold leading-6 text-stone-600">
                <b className="text-[18px] font-extrabold tracking-tight tabular-nums text-stone-950">{completeSets}</b>{" "}
                {completeSets === 1 ? "complete set" : "complete sets"}
              </span>}
            </div>
            {!compact && <div className="mt-0.5">
              <RecordSummary item={item} note={recordNote} view={view}/>
            </div>}
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {view.compactDebtPayment ? <span className="min-w-0 text-xs leading-4 text-stone-600">
                {item.old_debt_tenders?.map(tender => methodLabel(tender.method) + " " + formatNaira(tender.amount)).join(" · ") ?? compactMethod ?? "Method not recorded"} <span aria-hidden="true">·</span>{" "}
                <span className="whitespace-nowrap font-semibold text-stone-700">{item.remaining === 0
                  ? "Balance cleared" : `Balance after ${formatNaira(item.remaining)}`}</span>
                {view.paymentDuringSale && <> <span aria-hidden="true">·</span> During purchase</>}
              </span> : <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold leading-4 ${badge}`}>
                {view.compactPaidSale ? <>
                  <span className="sr-only">Paid in full</span><span aria-hidden="true">Paid</span>
                  {compactMethod && <span className="ml-1">· {compactMethod}</span>}
                </> : view.combined && !view.paidLater && item.checkout_balance !== null && item.checkout_balance > 0
                  ? `Balance after ${formatNaira(item.checkout_balance)}`
                  : view.status}
              </span>}
              <span className="flex min-w-0 items-center gap-1 text-[10px] font-semibold text-stone-400">
                {item.receipt_number && <span className="truncate">{item.receipt_number}</span>}
                {navigable && <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                  strokeLinejoin="round" className="shrink-0 text-stone-400 transition-transform group-hover:translate-x-0.5">
                  <path d="m9 18 6-6-6-6"/>
                </svg>}
              </span>
            </div>
          </div>
        </div>
  </>);
  return <li data-record-card className="overflow-hidden rounded-xl border border-[var(--rule)] bg-[var(--surface)]">{navigable ? <Link href={href} className={`group block transition-colors hover:bg-emerald-50/40 focus-visible:bg-emerald-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-emerald-700 ${cardPadding}`}>{content}</Link> :
    <div className={cardPadding}>{content}</div>}</li>;
}
