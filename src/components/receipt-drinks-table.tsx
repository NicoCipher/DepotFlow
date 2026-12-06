import { formatNaira } from "@/domain/products";
import { formatStoredQuantity } from "@/domain/sales";

type ReceiptDrink = {
  name: string;
  total_bottles: number;
  bottles_per_crate: number;
  whole_crates: number;
  amount: number;
};

export function ReceiptDrinksTable({ items, total }: { items: ReceiptDrink[]; total?: number }) {
  return (
    <section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-4 py-3 sm:px-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-extrabold">Drinks purchased</h2>
        {total !== undefined && <p className="text-sm font-extrabold tabular-nums">{formatNaira(total)}</p>}
      </div>
      <table className="mt-2 w-full border-collapse" aria-label="Drinks purchased">
        <thead>
          <tr className="text-[0.6875rem] font-semibold text-[var(--review-muted)]">
            <th scope="col" className="pb-1 text-left">Drink</th>
            <th scope="col" className="pb-1 text-center">Quantity</th>
            <th scope="col" className="pb-1 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={index} className="border-t border-[var(--rule)] align-baseline text-sm">
              <th scope="row" className="py-2 pr-2 text-left font-semibold [overflow-wrap:anywhere]">{item.name}</th>
              <td className="w-[32%] px-1 py-2 text-center text-xs leading-4 text-[var(--review-muted)] tabular-nums">{formatStoredQuantity(item, { compact: true })}</td>
              <td className="w-px whitespace-nowrap py-2 pl-2 text-right font-semibold tabular-nums">{formatNaira(item.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
