import { notFound } from "next/navigation";
import { DepotSellingPricesView } from "@/components/depot-selling-prices-view";
import { isUuid } from "@/domain/ids";
import { readDepotCrateSellingPrices } from "@/domain/depot-crate-selling-prices";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { readDepotMissingRetailPrices } from "@/lib/businesses/depot-missing-retail-prices";
import { saveBottleSellingPrice, saveCrateSellingPrice } from "./actions";

export default async function ManageCrateSellingPrices({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ q?: string; status?: string; pending?: string; unit?: string; product?: string; retailPending?: string }>;
}) {
  const [{ businessId }, search] = await Promise.all([params, searchParams]);
  if (!isUuid(businessId)) notFound();
  const { user, authError, supabase } = await getDepotPageSession();
  if (authError || !user) notFound();
  const { data: memberships, error: membershipError } = await readDepotPageMemberships(supabase);
  const membership = memberships?.find(m => m.business_id === businessId &&
    m.member_kind === "owner" && m.business_status === "active");
  if (membershipError || !membership) notFound();

  const unit = search.unit === "bottle" ? "bottle" : "crate";
  const readPrices = supabase.rpc.bind(supabase) as unknown as (
    name: "owner_depot_crate_selling_prices" | "owner_depot_bottle_selling_prices",
    args: { p_business_id: string },
  ) => PromiseLike<{ data: unknown; error: { code: string } | null }>;
  const [{ data, error }, retailReminders] = await Promise.all([
    readPrices(unit === "bottle" ? "owner_depot_bottle_selling_prices" : "owner_depot_crate_selling_prices", { p_business_id: businessId }),
    unit === "bottle" && search.retailPending === "1" ? readDepotMissingRetailPrices(supabase, businessId) : null,
  ]);
  if (error?.code === "42501") notFound();
  const prices = error ? null : readDepotCrateSellingPrices(data);
  const status = typeof search.status === "string" ? search.status : "";
  const query = typeof search.q === "string" ? search.q.trim().slice(0, 80) : "";
  const product = typeof search.product === "string" && isUuid(search.product) ? search.product : "";
  return <DepotSellingPricesView key={`${businessId}:${unit}:${search.pending ?? ""}:${query}:${status}:${product}:${search.retailPending ?? ""}`}
    selectedProduct={product} retailReminderIds={retailReminders}
    retailPending={unit === "bottle" && search.retailPending === "1"}
    businessId={businessId} businessName={membership.business_name} prices={prices}
    initialQuery={query} initialPending={unit === "crate" && search.pending === "1"} status={status} unit={unit}
    savePriceAction={unit === "bottle" ? saveBottleSellingPrice : saveCrateSellingPrice} />;
}
