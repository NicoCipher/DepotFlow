import { looseRetailReceiptLabel } from "@/domain/loose-retail-receipt";
import { formatNaira } from "@/domain/products";
import { formatStoredQuantity } from "@/domain/sales";
import { CustomerIcon } from "./customer-icon";

type ReceiptDrink = {
  name: string;
  total_bottles: number;
  bottles_per_crate: number;
  whole_crates: number;
  amount: number;
  looseRetailPricing?: unknown;
};

export function ReceiptDrinksTable({ items, total, compact = false, formatAmount = formatNaira }: { items: ReceiptDrink[]; total?: number; compact?: boolean; formatAmount?: (amount: number) => string }) {
  const showMore = compact && items.length > 4;
  function row(item: ReceiptDrink, index: number) {
    const breakdown=looseRetailReceiptLabel(item.looseRetailPricing,item,formatAmount);
    return (
      <tr key={index} className="border-t border-[var(--rule)] align-baseline text-sm">
        <th scope="row" className="py-2 pr-2 text-left font-semibold [overflow-wrap:anywhere]">{item.name}{breakdown && <span className="mt-1 block text-xs font-normal text-[var(--review-muted)]">{breakdown}</span>}</th>
        <td className="w-[32%] px-1 py-2 text-center text-xs leading-4 text-[var(--review-muted)] tabular-nums">{formatStoredQuantity(item, { compact: true })}</td>
        <td className="w-px whitespace-nowrap py-2 pl-2 text-right font-semibold tabular-nums">{formatAmount(item.amount)}</td>
      </tr>
    );
  }

  return (
    <section id={compact ? "all-drinks" : undefined} className="group/drinks rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 py-3 sm:px-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-extrabold">Drinks purchased</h2>
        {total !== undefined && <p className="text-sm font-extrabold tabular-nums">{formatAmount(total)}</p>}
      </div>
      <table className="mt-2 w-full border-collapse" aria-label="Drinks purchased">
        <thead>
          <tr className="text-[0.6875rem] font-semibold text-[var(--review-muted)]">
            <th scope="col" className="pb-1 text-left">Drink</th>
            <th scope="col" className="pb-1 text-center">Quantity</th>
            <th scope="col" className="pb-1 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>{(showMore ? items.slice(0, 3) : items).map(row)}</tbody>
        {showMore && <>
          <tbody className="group-target/drinks:hidden sm:hidden">
            <tr><td colSpan={3} className="border-t border-[var(--rule)]">
              <details className="group/list">
                <summary aria-controls="receipt-extra-drinks" className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-[#225b45] [&::-webkit-details-marker]:hidden">
                  <span className="group-open/list:hidden">Show all {items.length} drinks</span>
                  <span className="hidden group-open/list:inline">Show fewer drinks</span>
                  <CustomerIcon name="chevron" className="size-4 group-open/list:rotate-90" />
                </summary>
              </details>
            </td></tr>
          </tbody>
          <tbody id="receipt-extra-drinks" className="hidden group-has-[details[open]]/drinks:table-row-group group-target/drinks:table-row-group sm:table-row-group">
            {items.slice(3).map(row)}
          </tbody>
        </>}
      </table>
    </section>
  );
}
