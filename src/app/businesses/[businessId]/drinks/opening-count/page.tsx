import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { DepotPrepriceForm } from "@/components/depot-preprice-form";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { parseBulkDrinkCounts } from "@/domain/depot-bulk-counts";
import { parsePrepriceOpening, prepriceAction } from "@/domain/depot-preprice";
import { createClient } from "@/lib/supabase/server";

export default async function OpeningBeforePrice({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const setup = await loadOwnerAssortment(businessId);
  if (setup.state !== "ready") notFound();
  const base = `/businesses/${businessId}`;
  const supabase = await createClient();
  const bulk = await supabase.rpc("read_depot_bulk_drink_counts", { p_business_id: businessId });
  if (!bulk.error && parseBulkDrinkCounts(bulk.data)) redirect(`${base}/drinks/count-list`);
  const read = await supabase.rpc("read_depot_preprice_opening", { p_business_id: businessId });
  const opening = read.error ? null : parsePrepriceOpening(read.data);
  if (!opening) redirect(`${base}/drinks`);
  const next = prepriceAction(opening, base);
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      <Link href={`${base}/drinks`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
      </Link>
      <header>
        <p className="text-sm font-semibold text-[var(--review-muted)]">{setup.name} · Depot setup</p>
        <h1 className="mt-1 text-2xl font-extrabold">{opening.step === "packaging" ? "Packaging needs review" : next?.label}</h1>
        <p className="mt-2 text-sm">Goldberg · NB · {opening.pockets} bottles per crate</p>
      </header>
      {opening.fullCrates !== undefined && <aside className="rounded-xl border border-[var(--rule)] p-3 text-sm">
        <strong>Drink count saved</strong>
        <p>{opening.fullCrates} full crates · {opening.looseBottles} loose bottles</p>
        {opening.emptyCrates != null && <p>{opening.emptyCrates} empty crates · {opening.emptyBottles} empty bottles</p>}
      </aside>}
      {opening.step !== "packaging" ? <DepotPrepriceForm businessId={businessId} opening={opening} /> :
        <p>Your counts are saved, but the packaging changed. DepotFlow needs to verify it before finishing setup.</p>}
    </section>
  );
}
