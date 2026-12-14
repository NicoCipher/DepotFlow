import { notFound } from "next/navigation";
import { DepotSellingPricesView } from "@/components/depot-selling-prices-view";
import { isUuid } from "@/domain/ids";
import { readDepotCrateSellingPrices } from "@/domain/depot-crate-selling-prices";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { saveCrateSellingPrice } from "./actions";

export default async function ManageCrateSellingPrices({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ q?: string; status?: string; pending?: string }>;
}) {
  const [{ businessId }, search] = await Promise.all([params, searchParams]);
  if (!isUuid(businessId)) notFound();
  const { user, authError, supabase } = await getDepotPageSession();
  if (authError || !user) notFound();
  const { data: memberships, error: membershipError } = await readDepotPageMemberships(supabase);
  const membership = memberships?.find(m => m.business_id === businessId &&
    m.member_kind === "owner" && m.business_status === "active");
  if (membershipError || !membership) notFound();

  const { data, error } = await supabase.rpc("owner_depot_crate_selling_prices", { p_business_id: businessId });
  if (error?.code === "42501") notFound();
  const prices = error ? null : readDepotCrateSellingPrices(data);
  const status = typeof search.status === "string" ? search.status : "";
  const query = typeof search.q === "string" ? search.q.trim().slice(0, 80) : "";
  return <DepotSellingPricesView key={`${businessId}:${search.pending ?? ""}:${query}:${status}`}
    businessId={businessId} businessName={membership.business_name} prices={prices}
    initialQuery={query} initialPending={search.pending === "1"} status={status}
    savePriceAction={saveCrateSellingPrice} />;
}
