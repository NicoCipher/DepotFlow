import Link from "next/link";
import { ConfirmOpeningCrates, type CrateReviewRow } from "@/components/confirm-opening-crates";
import { readCatalogueCrateLabels } from "@/domain/depot-catalogue-crate";
import { isUuid } from "@/domain/ids";
import type { Json } from "@/types/database";
import { notFound } from "next/navigation";
import { DepotBulkCountList } from "@/components/depot-bulk-count-list";
import { CustomerIcon } from "@/components/customer-icon";
import { SuccessToast } from "@/components/success-toast";
import { parseBulkDrinkCounts } from "@/domain/depot-bulk-counts";
import { depotDrinkDraftKey, parseSharedDrinkSelection } from "@/domain/depot-drink-draft";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";

function crateReview(value: Json): { token: string; rows: CrateReviewRow[] } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || typeof value.token !== "string" || !/^[a-f0-9]{64}$/.test(value.token)
      || !Array.isArray(value.options) || !value.options.length) return null;
  const rows = value.options.flatMap(row => {
    if (!row || typeof row !== "object" || Array.isArray(row)
        || typeof row.id !== "string" || !isUuid(row.id)
        || typeof row.name !== "string" || typeof row.label !== "string" || typeof row.bottleSize !== "string"
        || typeof row.pockets !== "number" || !Number.isInteger(row.pockets) || row.pockets < 1
        || typeof row.fullCrates !== "number" || !Number.isInteger(row.fullCrates) || row.fullCrates < 0
        || typeof row.looseBottles !== "number" || !Number.isInteger(row.looseBottles) || row.looseBottles < 0) return [];
    return [{ id: row.id, name: row.name, label: row.label, bottleSize: row.bottleSize,
      pockets: row.pockets, fullCrates: row.fullCrates, looseBottles: row.looseBottles }];
  });
  return rows.length === value.options.length ? { token: value.token, rows } : null;
}

export default async function CountDrinksList({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ saved?: string; corrected?: string; crates?: string }>;
}) {
  const { businessId } = await params;
  const setup = await loadOwnerAssortment(businessId);
  if (setup.state !== "ready") notFound();
  const supabase = await createClient();
  const [read, search, shared, crateMatches, reference] = await Promise.all([supabase.rpc("read_depot_bulk_drink_counts", {
    p_business_id: businessId,
  }), searchParams,supabase.rpc("read_depot_opening_drink_selection", {p_business_id:businessId}),
    supabase.rpc("confirm_saved_opening_crates", {p_business_id:businessId}),
    supabase.rpc("read_depot_crate_reference", {p_business_id:businessId})]);
  const rows = read.error ? null : parseBulkDrinkCounts(read.data);
  if (!rows) notFound();
  const review = crateMatches.error ? null : crateReview(crateMatches.data);
  const labels = readCatalogueCrateLabels(reference.error ? null : reference.data);
  const catalogue = setup.snapshot.catalogue.map(({ id, name }) => {
    const row = rows.find(row => row.catalogueId === id);
    const crate = labels.get(id);
    return { id, name, crateLabel: row?.ready && !row.countPackKind && !row.needsMappingReview &&
      crate?.pockets === row.pockets ? crate.label : undefined };
  });
  return (
    <section className="mx-auto w-full max-w-xl space-y-4 pb-8">
      {search.crates === "confirmed" && <SuccessToast message="Crate matches saved. Counts unchanged." />}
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
      {review && <ConfirmOpeningCrates key={review.token} businessId={businessId} {...review} />}
      <DepotBulkCountList crateReviewPending={!!review} businessId={businessId} results={rows} catalogue={catalogue}
        sharedIds={shared.error ? undefined : (s => s?.revision ? s.ids : undefined)(parseSharedDrinkSelection(shared.data))}
        storageKey={depotDrinkDraftKey(setup.ownerId,businessId)} />
    </section>
  );
}
