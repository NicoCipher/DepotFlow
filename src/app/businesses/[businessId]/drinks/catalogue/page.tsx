import Link from "next/link";
import { CustomerIcon } from "@/components/customer-icon";
import { DepotDrinkSelection } from "@/components/depot-drink-selection";
import { parsePrepriceOpening } from "@/domain/depot-preprice";
import { physicalOpeningAction } from "@/domain/depot-setup-next";
import { setupOpeningSnapshot } from "@/domain/opening-readiness";
import { createClient } from "@/lib/supabase/server";
import { parseBulkDrinkCounts } from "@/domain/depot-bulk-counts";
import { depotDrinkDraftKey, parseSharedDrinkSelection } from "@/domain/depot-drink-draft";
import { catalogueImageUrl } from "@/domain/product-images";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { parseCatalogueCrates } from "@/domain/depot-catalogue-crate";
import { isUuid } from "@/domain/ids";

export default async function DepotDrinkCataloguePage({
  params,searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ q?: string; review?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) return null;
  const data = await loadOwnerAssortment(businessId);
  if (data.state !== "ready") return (
    <section className="mx-auto max-w-2xl space-y-4">
      <Link href="/businesses" className="depot-flow-control -ml-3"><CustomerIcon name="chevron" className="size-4 rotate-180" /> Your depots</Link>
      <h1>{data.state === "incomplete"
        ? "Complete drinks catalogue is unavailable"
        : "Drink setup is not available yet"}</h1>
      <p className="text-sm text-stone-600">
        {data.state === "incomplete"
          ? "The catalogue is larger than the safe setup preview limit. Setup is paused until the full list can be loaded; no prices or stock were changed."
          : "No prices, crates or stock were changed. Guided setup is locked until the multi-business release has been approved."}
      </p>
    </section>
  );

  const supabase = await createClient();
  const [search, readiness, preprice, shared, counts, reference] = await Promise.all([
    searchParams,
    supabase.rpc("preview_business_opening_readiness", { p_business_id: businessId }),
    supabase.rpc("read_depot_preprice_opening", { p_business_id: businessId }),
    supabase.rpc("read_depot_opening_drink_selection", { p_business_id: businessId }),
    supabase.rpc("read_depot_bulk_drink_counts", { p_business_id: businessId }),
    supabase.rpc("read_depot_crate_reference", { p_business_id: businessId }),
  ]);
  const nextCount = physicalOpeningAction(
    readiness.error ? null : setupOpeningSnapshot(readiness.data, businessId),
    `/businesses/${businessId}`,
  );
  const { snapshot } = data;
  return (
    <DepotDrinkSelection
      key={`${data.ownerId}:${businessId}:${search.review === "1" ? "review" : "edit"}`}
      businessId={businessId}
      shared={shared.error ? null : parseSharedDrinkSelection(shared.data)}
      countedIds={(counts.error ? [] : parseBulkDrinkCounts(counts.data) ?? []).filter(row => row.looseBottles !== null).map(row => row.catalogueId)}
      draftKey={depotDrinkDraftKey(data.ownerId, businessId)}
      initialReview={search.review === "1"}
      base={`/businesses/${businessId}`}
      name={data.name}
      catalogue={snapshot.catalogue.map((item) => ({
        id: item.id, name: item.name, manufacturer: item.manufacturer,
        image: catalogueImageUrl(item.imagePath),
      }))}
      configuredIds={snapshot.configuredDrinks.map((item) => item.catalogueId)}
      nextCount={nextCount}
      preprice={preprice.error ? null : parsePrepriceOpening(preprice.data)}
      catalogueCrates={reference.error ? [] : parseCatalogueCrates(reference.data)}
      initialQuery={typeof search.q === "string" ? search.q.trim().slice(0, 100) : ""}
    />
  );
}
