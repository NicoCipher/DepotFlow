import Link from "next/link";
import { notFound } from "next/navigation";
import { DepotBulkCountList } from "@/components/depot-bulk-count-list";
import { CustomerIcon } from "@/components/customer-icon";
import { SuccessToast } from "@/components/success-toast";
import { parseOpeningBreweryEmpties } from "@/domain/opening-brewery-empties";
import { parseBulkDrinkCounts } from "@/domain/depot-bulk-counts";
import { depotDrinkDraftKey } from "@/domain/depot-drink-draft";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";

export default async function CountDrinksList({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ saved?: string; corrected?: string }>;
}) {
  const { businessId } = await params;
  const setup = await loadOwnerAssortment(businessId);
  if (setup.state !== "ready") notFound();
  const supabase = await createClient();
  const [read, search, empties] = await Promise.all([supabase.rpc("read_depot_bulk_drink_counts", {
    p_business_id: businessId,
  }), searchParams, supabase.rpc("read_opening_brewery_empties", { p_business_id: businessId })]);
  const rows = read.error ? null : parseBulkDrinkCounts(read.data);
  if (!rows) notFound();
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      {search.corrected === "1" && <SuccessToast message="Drink count corrected." />}
      {search.saved === "1" && <SuccessToast message="Drink counts saved." />}
      <Link href={`/businesses/${businessId}/drinks`} className="depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Setup checklist
      </Link>
      <header>
        <p className="text-sm font-semibold text-[var(--review-muted)]">{setup.name} · Depot setup</p>
        <h1 className="mt-1 text-2xl font-extrabold">Count drinks</h1>
        <p className="mt-2 text-sm">Count what’s on hand for several drinks at once. Leave empties and prices for later.</p>
      </header>
      <DepotBulkCountList businessId={businessId} results={rows} catalogue={setup.snapshot.catalogue}
        canCountEmpties={!empties.error && parseOpeningBreweryEmpties(empties.data) !== null}
        storageKey={depotDrinkDraftKey(setup.ownerId,businessId)} />
    </section>
  );
}
