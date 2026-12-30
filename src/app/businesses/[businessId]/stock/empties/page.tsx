import { depotStockLinks } from "@/domain/depot-stock-links";
import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DepotEmptyStockHeader } from "@/components/depot-empty-stock-header";
import { parseBrewerySurplusRead } from "@/domain/brewery-surplus-empty-stock";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession } from "@/lib/businesses/depot-page-session";
import { readBreweryEmptyDetails } from "@/lib/depot/on-hand-empties";
import { brewerySurplusRpc } from "@/lib/depot/brewery-surplus-empty-stock";
import { BrewerySurplusForm } from "./surplus-form";
import { ownerEmptySetsRpc } from "@/lib/depot/owner-empty-set-assembly";
import { PackingRecoveryLink } from "./packing-recovery-link";

export default async function StockEmptiesPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ businessId }, { page: rawPage }] = await Promise.all([params, searchParams]);
  const page = typeof rawPage === "string" && /^\d{1,6}$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1;
  const href = `/businesses/${businessId}/stock/empties`;
  if (!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (!user || authError) notFound();
  const [{ data, error }, intakeAccess, packingOptions] = await Promise.all([
    brewerySurplusRpc(supabase)("owner_brewery_surplus_empty_stock", {
      p_business_id: businessId, p_include_returns: true, p_offset: (page - 1) * 20,
    }),
    customerEmptiesRpc(supabase)("can_record_customer_empty_intake", { p_business_id: businessId }),
    ownerEmptySetsRpc(supabase)("list_owner_empty_set_assembly_options",{p_business:businessId}),
  ]);
  const snapshot = error ? null : parseBrewerySurplusRead(data);
  if (!snapshot) notFound();

  const details = await readBreweryEmptyDetails(supabase, businessId);
  const packingLinks=new Map<string,string>();
  if (!packingOptions.error && Array.isArray(packingOptions.data)) {
    const repeated=new Set<string>();
    for (const row of packingOptions.data as unknown[]) {
      if (typeof row!=="object" || row===null || !("productId" in row) || typeof row.productId!=="string" || !isUuid(row.productId)
        || !("bottleType" in row) || typeof row.bottleType!=="string" || !row.bottleType.trim() || repeated.has(row.bottleType)) continue;
      if (packingLinks.has(row.bottleType)) { packingLinks.delete(row.bottleType); repeated.add(row.bottleType); }
      else packingLinks.set(row.bottleType,`${href}/pack/${row.productId}`);
    }
  }
  return <DepotEmptyStockHeader details={details} stockHref={`/businesses/${businessId}/stock`} totals={snapshot.totals}
    packingLinks={packingLinks} packingRecovery={<PackingRecoveryLink actor={user.id} businessId={businessId} />}
    customerReturnsHref={!intakeAccess.error && intakeAccess.data === true
      ? depotStockLinks(`/businesses/${businessId}`).receiveEmpties : undefined} hasSavedReturns={snapshot.returns.length>0} openSavedReturns={page > 1}>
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
