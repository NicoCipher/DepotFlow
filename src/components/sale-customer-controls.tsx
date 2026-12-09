import type { Ref } from "react";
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

export function SaleCustomerSearch({query, onSearch, onAdd, editing = false, addButtonRef}: {
  query: string;
  onSearch: (query: string) => void;
  onAdd?: () => void;
  editing?: boolean;
  addButtonRef?: Ref<HTMLButtonElement>;
}) {
  return <div>
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
      <label htmlFor="sale-customer-search" className="!mb-0 text-sm font-bold">Search<span className="sr-only"> by name or phone</span></label>
      {onAdd && <button type="button" ref={addButtonRef} aria-expanded={editing}
        aria-controls="sale-add-customer"
        className="depot-flow-control min-h-11 shrink-0 gap-1.5 px-1.5 text-sm font-semibold no-underline"
        onClick={onAdd}>
        <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="7" r="3.5"/><path d="M2.5 20v-1a6.5 6.5 0 0 1 12.8-1.5M19 8v7m-3.5-3.5h7"/>
        </svg>
        Add customer
      </button>}
    </div>
    <div className="relative">
      <SaleIcon name="search" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-[var(--review-muted)]"/>
      <input id="sale-customer-search" type="search" placeholder="Name or phone number" maxLength={120}
        className="font-semibold !pl-10 placeholder:font-semibold placeholder:text-[var(--review-muted)]"
        value={query} onChange={event=>onSearch(event.currentTarget.value)}/>
    </div>
  </div>;
}
