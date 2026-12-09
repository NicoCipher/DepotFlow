import { SaleIcon } from "./sale-icon";

export function SaleWalkInButton({ onChoose }: { onChoose: () => void }) {
  return <button type="button"
    className="flex min-h-14 w-full items-center gap-2.5 rounded-xl border border-emerald-600 bg-emerald-50 px-3 py-2 text-left hover:bg-emerald-100"
    onClick={onChoose}>
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-950">
      <SaleIcon name="bag" className="size-4"/>
    </span>
    <span className="min-w-0 flex-1">
      <strong className="block text-base leading-5 text-emerald-950">Continue as walk-in</strong>
      <span className="mt-0.5 block text-xs leading-4 text-[var(--review-muted)]">No name or phone needed · Pay in full</span>
    </span>
    <SaleIcon name="arrow" className="size-5 shrink-0 text-emerald-800"/>
  </button>;
}

export function SaleCustomerSearch({query, onSearch, onAdd}: {
  query: string;
  onSearch: (query: string) => void;
  onAdd?: () => void;
}) {
  return <div>
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
      <label htmlFor="sale-customer-search" className="!mb-0 text-sm font-bold">Search by name or phone</label>
      {onAdd && <button type="button"
        className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-2.5 text-sm font-bold text-emerald-950 hover:bg-emerald-100"
        onClick={onAdd}><SaleIcon name="plus" className="size-4"/> Add customer</button>}
    </div>
    <div className="relative">
      <SaleIcon name="search" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-[var(--review-muted)]"/>
      <input id="sale-customer-search" type="search" placeholder="Name or phone number" maxLength={120}
        className="font-semibold !pl-10 placeholder:font-semibold placeholder:text-[var(--review-muted)]"
        value={query} onChange={event=>onSearch(event.currentTarget.value)}/>
    </div>
  </div>;
}
