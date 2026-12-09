import { SaleIcon } from "./sale-icon";

export function SaleWalkInButton({ onChoose, disabled }: { onChoose: () => void; disabled?: boolean }) {
  return <button type="button" disabled={disabled}
    className="flex min-h-14 w-full items-center gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3 py-2 text-left hover:border-emerald-700"
    onClick={onChoose}>
    <span className="min-w-0 flex-1">
      <strong className="block text-sm font-bold leading-5">Continue as walk-in</strong>
      <span className="block text-xs leading-4 text-[var(--review-muted)]">No name or phone needed · Pay in full</span>
    </span>
    <SaleIcon name="arrow" className="size-4 shrink-0 text-emerald-800"/>
  </button>;
}

export function SaleCustomerSearch({query, onSearch}: {
  query: string;
  onSearch: (query: string) => void;
}) {
  return <div className="relative">
    <label htmlFor="sale-customer-search" className="sr-only">Search by name or phone</label>
    <SaleIcon name="search" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-[var(--review-muted)]"/>
    <input id="sale-customer-search" type="search" placeholder="Name or phone number" maxLength={120}
      className="font-semibold !pl-10 placeholder:font-semibold placeholder:text-[var(--review-muted)]"
      value={query} onChange={event=>onSearch(event.currentTarget.value)}/>
  </div>;
}

export function SaleAddCustomerToggle({open,busy,onToggle}:{
  open:boolean; busy:boolean; onToggle:()=>void;
}) {
  return <button type="button" aria-expanded={open} aria-controls="sale-add-customer"
    aria-label={open ? "Close add customer" : "Add customer"} disabled={busy}
    className={"flex min-h-11 w-full items-center gap-2.5 rounded-xl py-1.5 pr-2.5 pl-3 text-sm font-semibold text-[var(--foreground)] focus-visible:-outline-offset-2 sm:pl-4" + (open ? "" : " hover:bg-[var(--surface-soft)]")}
    onClick={onToggle}>
    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-soft)] text-emerald-800 dark:text-emerald-200">
      <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="7" r="3.5"/><path d="M2.5 20v-1a6.5 6.5 0 0 1 12.8-1.5M19 8v7m-3.5-3.5h7"/>
      </svg>
    </span>
    <span className="flex-1 text-left">Add customer</span>
    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[var(--review-muted)]">
      <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d={open ? "m6 6 12 12M18 6 6 18" : "m7 10 5 5 5-5"}/>
      </svg>
    </span>
  </button>;
}
