import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DepotEmptyStockHeader } from "@/components/depot-empty-stock-header";
import { parseBrewerySurplusRead } from "@/domain/brewery-surplus-empty-stock";
import { canRunCrateCountRehearsal } from "@/domain/depot-crate-count-rehearsal";
import { readPackingCountReview } from "@/domain/packing-physical-crate-count";
import { CrateCountRehearsal } from "./crate-count-rehearsal";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession } from "@/lib/businesses/depot-page-session";
import { readBreweryEmptyDetails } from "@/lib/depot/on-hand-empties";
import { brewerySurplusRpc } from "@/lib/depot/brewery-surplus-empty-stock";
import { BrewerySurplusForm } from "./surplus-form";

export default async function StockEmptiesPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ page?: string | string[]; rehearseCount?: string | string[]; packingType?: string | string[] }>;
}) {
  const [{ businessId }, { page: rawPage, rehearseCount, packingType }] = await Promise.all([params, searchParams]);
  const page = typeof rawPage === "string" && /^\d{1,6}$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1;
  const href = `/businesses/${businessId}/stock/empties`;
  if (!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (!user || authError) notFound();
  if (rehearseCount === "1") {
    if (user.id !== process.env.DEPOTFLOW_CRATE_COUNT_E2E_OWNER || !canRunCrateCountRehearsal({
      ci: process.env.GITHUB_ACTIONS, enabled: process.env.DEPOTFLOW_CRATE_COUNT_E2E,
      loopback: process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, businessId,
    })) notFound();
    const packing = packingType !== undefined;
    if (packing && (typeof packingType !== "string" || !isUuid(packingType))) notFound();
    const crateTypeId = typeof packingType === "string" ? packingType : "a7310000-0000-4000-9000-000000000041";
    // Use the signed-in owner read policy on the exact synthetic crate.
    const [crate, stock] = await Promise.all([
      supabase.from("crate_types").select("name").eq("business_id", businessId)
        .eq("id", crateTypeId).eq("is_legacy", false).maybeSingle(),
      supabase.from("empty_crate_stock").select("quantity").eq("business_id", businessId)
        .eq("crate_type_id", crateTypeId).maybeSingle(),
    ]);
    if (crate.error || !crate.data || stock.error) notFound();
    const businessDate = new Intl.DateTimeFormat("sv-SE", {
      year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Africa/Lagos",
    }).format(new Date());
    let packingReview: ReturnType<typeof readPackingCountReview> = null;
    if (packing) {
      type ReviewRpc = (name:"disposable_packing_count_review",
        args:{p_depot:string;p_type:string})=>PromiseLike<{data:unknown;error:unknown}>;
      const response = await (supabase.rpc.bind(supabase) as unknown as ReviewRpc)(
        "disposable_packing_count_review",{p_depot:businessId,p_type:crateTypeId});
      packingReview = response.error ? null : readPackingCountReview(response.data,businessId,crateTypeId);
      if (!packingReview) notFound();
    }
    return <CrateCountRehearsal depotId={businessId} ownerId={user.id}
      crateTypeId={crateTypeId} crateName={crate.data.name} quantity={stock.data?.quantity ?? 0}
      businessDate={businessDate} packingReview={packingReview} />;
  }
  const [{ data, error }, intakeAccess] = await Promise.all([
    brewerySurplusRpc(supabase)("owner_brewery_surplus_empty_stock", {
      p_business_id: businessId, p_include_returns: true, p_offset: (page - 1) * 20,
    }),
    customerEmptiesRpc(supabase)("can_record_customer_empty_intake", { p_business_id: businessId }),
  ]);
  const snapshot = error ? null : parseBrewerySurplusRead(data);
  if (!snapshot) notFound();

  const details = await readBreweryEmptyDetails(supabase, businessId);
  return <DepotEmptyStockHeader details={details} stockHref={`/businesses/${businessId}/stock`} totals={snapshot.totals}
    customerReturnsHref={!intakeAccess.error && intakeAccess.data === true
      ? `/businesses/${businessId}/customers?task=receive-empties` : undefined} hasSavedReturns={snapshot.returns.length>0} openSavedReturns={page > 1}>
    <section className="space-y-2" aria-labelledby="add-leftover-sets">
      <header>
        <h2 id="add-leftover-sets" className="text-lg font-extrabold">Add leftover sets</h2>
        <p className="text-sm text-[var(--review-muted)]">Choose the saved customer return they came from.</p>
      </header>
      {snapshot.returns.length > 0 ? <BrewerySurplusForm key={page} businessId={businessId} actorId={user.id} returns={snapshot.returns.slice(0, 20)} />
        : <p className="border-t border-[var(--rule)] py-3 text-sm text-[var(--review-muted)]">No saved returns have leftover sets to review.</p>}
      {(page > 1 || snapshot.returns.length > 20) && <nav aria-label="Saved return pages" className="flex flex-wrap gap-2">
        {page > 1 && <Link href={`${href}?page=${page - 1}`} className="depot-flow-control min-h-11">Newer returns</Link>}
        {snapshot.returns.length > 20 && <Link href={`${href}?page=${page + 1}`} className="depot-flow-control min-h-11">Older returns</Link>}
      </nav>}
    </section>
  </DepotEmptyStockHeader>;
}
