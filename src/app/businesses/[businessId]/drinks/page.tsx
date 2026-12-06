import { parseGoldbergHandoff } from "@/domain/depot-goldberg-handoff";
import { depotDrinkDraftKey, eligibleDrinkChoices, parseSharedDrinkSelection } from "@/domain/depot-drink-draft";
import { CustomerIcon } from "@/components/customer-icon";
import { SuccessToast } from "@/components/success-toast";
import { ExistingSchemaSetupHome } from "@/components/existing-schema-setup-home";
import { createClient } from "@/lib/supabase/server";
import { parseBulkDrinkCounts } from "@/domain/depot-bulk-counts";
import { parseOpeningPriceDrafts } from "@/domain/depot-opening-prices";
import { parseOpeningReturns } from "@/domain/opening-returns";
import { parsePrepriceOpening } from "@/domain/depot-preprice";
import { setupOpeningSnapshot } from "@/domain/opening-readiness";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { isUuid } from "@/domain/ids";

export default async function NewDepotDrinksPage({
  params,searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ q?: string; priced?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) return null;
  const data = await loadOwnerAssortment(businessId);
  if (data.state !== "ready") return (
    <section className="mx-auto max-w-2xl space-y-4">
      <Link href={`/businesses/${businessId}`} className="depot-flow-control -ml-3"><CustomerIcon name="chevron" className="size-4 rotate-180" /> Depot Home</Link>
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

  const { q, priced } = await searchParams;
  if (typeof q === "string" && q.trim()) {
    const search = new URLSearchParams({ q: q.trim().slice(0,100) });
    redirect(`/businesses/${businessId}/drinks/catalogue?${search}`);
  }
  // Display progress from the existing read-only owner checks. Do not
  // change the existing sign-in route, setup forms, or transaction gates.
  const supabase = await createClient();
  const pilot = await supabase.rpc("read_depot_goldberg_handoff", {p_business_id:businessId});
  if (!pilot.error && parseGoldbergHandoff(pilot.data,businessId)?.state==="posted")
    redirect(`/businesses/${businessId}/opening?view=drafts`);
  const [readiness, ownerReview, preprice, bulk, empties, shared, prices] = await Promise.all([
    supabase.rpc("preview_business_opening_readiness", { p_business_id: businessId }),
    supabase.rpc("business_opening_review_status", { p_business_id: businessId }),
    supabase.rpc("read_depot_preprice_opening", { p_business_id: businessId }),
    supabase.rpc("read_depot_bulk_drink_counts", { p_business_id: businessId }),
    supabase.rpc("read_depot_opening_returns", { p_business_id: businessId }),
    supabase.rpc("read_depot_opening_drink_selection", { p_business_id: businessId }),
    supabase.rpc("read_depot_opening_price_drafts", { p_business_id: businessId }),
  ]);
  const countList = bulk.error ? null : parseBulkDrinkCounts(bulk.data);
  const emptyRows = empties.error ? null : parseOpeningReturns(empties.data);
  const pricing = prices.error ? null : parseOpeningPriceDrafts(prices.data);
  const guided = preprice.error ? null : parsePrepriceOpening(preprice.data);
  const opening = readiness.error ? null : setupOpeningSnapshot(readiness.data, businessId);
  const status = ownerReview.data;
  let reviewed: boolean | null = null;
  if (!ownerReview.error && status && typeof status === "object" && !Array.isArray(status) &&
      status.businessId === businessId && status.businessStatus === "setup") {
    if (status.reviewRecorded === false) reviewed = false;
    if (status.reviewRecorded === true && typeof status.reviewToken === "string") {
      const prepared = await supabase.rpc("prepare_business_opening_review", { p_business_id: businessId });
      const result = prepared.data;
      if (!prepared.error && result && typeof result === "object" && !Array.isArray(result) &&
          result.reviewToken === status.reviewToken && result.reviewOnly === true) reviewed = true;
    }
  }
  const pricedDrink = typeof priced === "string" && isUuid(priced)
    ? data.snapshot.configuredDrinks.find((drink) => drink.catalogueId === priced)
    : undefined;
  return (
    <section className="mx-auto w-full max-w-2xl space-y-5 pb-8">
      {pricedDrink && <SuccessToast message={`Selling price is set for ${pricedDrink.name}.`} />}
      <Link href={`/businesses/${businessId}`} className="depot-identity-back depot-flow-control -ml-3">
        <CustomerIcon name="chevron" className="size-4 rotate-180" /> Depot Home
      </Link>
      <ExistingSchemaSetupHome id={businessId} name={data.name} snapshot={opening} recorded={reviewed}
        deviceDraft={{
          prices: pricing ? {
            total:pricing.rows.length,
            saved:pricing.rows.filter(r => r.selling && r.units && !r.needsReview && !r.basisChanged).length,
          } : undefined,
          shared: shared.error ? null : parseSharedDrinkSelection(shared.data),
          storageKey: depotDrinkDraftKey(data.ownerId, businessId),
          businessBase: `/businesses/${businessId}`,
          preprice: countList ? undefined : guided ?? undefined,
          countList: countList ?? undefined,
          emptyCratesCounted: emptyRows ? Object.keys(emptyRows.counts).length : undefined,
          canSetUpDrinks: data.snapshot.crateTypes.length > 0,
          eligibleIds: eligibleDrinkChoices(data.snapshot.catalogue.map(({ id }) => id),
            data.snapshot.configuredDrinks.map(({ catalogueId }) => catalogueId)),
        }}
      />
      {!countList && (!guided || guided.step === "drink") && <Link href={`/businesses/${businessId}/drinks/packaging`} className="depot-flow-control -ml-3">
        <CustomerIcon name="crate" className="size-4" /> Packaging settings
      </Link>}
    </section>
  );
}
