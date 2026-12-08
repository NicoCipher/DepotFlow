import { createClient } from "@/lib/supabase/server";
import { CustomerIcon } from "@/components/customer-icon";

const maxRows = 200;
const number = new Intl.NumberFormat("en-NG");

export async function DepotCustomerEmptiesOwed({ businessId, customerId, initiallyOpen = false }: {
  businessId: string;
  customerId: string;
  initiallyOpen?: boolean;
}) {
  const supabase = await createClient();
  const [bottles, crates] = await Promise.all([
    supabase.from("bottle_obligations").select("bottle_type,quantity")
      .filter("business_id", "eq", businessId).eq("customer_id", customerId)
      .gt("quantity", 0).order("bottle_type").limit(maxRows + 1),
    supabase.from("crate_obligations")
      .select("crate_type_id,crate_type,quantity,crate_types!crate_obligations_crate_type_id_fkey(name,pocket_count)")
      .filter("business_id", "eq", businessId).eq("customer_id", customerId)
      .gt("quantity", 0).order("crate_type_id").limit(maxRows + 1),
  ]);

  if (bottles.error || crates.error || !bottles.data || !crates.data ||
      bottles.data.length > maxRows || crates.data.length > maxRows) {
    return <p role="status" className="rounded-xl border border-stone-200 p-3 text-sm text-stone-700">
      The full empties balance couldn’t load. Don’t treat it as zero.
    </p>;
  }

  const totalBottles = bottles.data.reduce((sum, row) => sum + row.quantity, 0);
  const totalCrates = crates.data.reduce((sum, row) => sum + row.quantity, 0);
  if (totalBottles === 0 && totalCrates === 0) return null;
  const summary = [
    totalBottles && `${number.format(totalBottles)} ${totalBottles === 1 ? "bottle" : "bottles"}`,
    totalCrates && `${number.format(totalCrates)} ${totalCrates === 1 ? "crate" : "crates"}`,
  ].filter(Boolean).join(" · ");

  return <details open={initiallyOpen || undefined} className="group rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-3">
    <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-1 [&::-webkit-details-marker]:hidden">
      <span className="font-bold">Empties owed</span>
      <span className="flex items-center gap-2 text-sm font-semibold tabular-nums text-stone-700">
        {summary}<CustomerIcon name="chevron" className="size-4 group-open:rotate-90" />
      </span>
    </summary>
    <div className="space-y-3 border-t border-[var(--rule)] px-1 pb-3 pt-2">
      {bottles.data.length > 0 && <section aria-label="Bottles owed">
        <h3 className="text-xs font-semibold text-stone-600">Bottles owed</h3>
        <ul className="divide-y divide-stone-200">
          {bottles.data.map(row => <li key={row.bottle_type} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="break-words">{row.bottle_type}</span><strong className="tabular-nums">{number.format(row.quantity)}</strong>
          </li>)}
        </ul>
      </section>}
      {crates.data.length > 0 && <section aria-label="Crates owed">
        <h3 className="text-xs font-semibold text-stone-600">Crates owed</h3>
        <ul className="divide-y divide-stone-200">
          {crates.data.map(row => <li key={row.crate_type_id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="break-words">{row.crate_types?.pocket_count ? `${row.crate_types.name} · ${row.crate_types.pocket_count} pockets` : row.crate_types?.name ?? row.crate_type ?? "Crate type not recorded"}</span>
            <strong className="tabular-nums">{number.format(row.quantity)}</strong>
          </li>)}
        </ul>
      </section>}
    </div>
  </details>;
}
