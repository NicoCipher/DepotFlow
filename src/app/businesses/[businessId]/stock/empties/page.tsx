import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { countActivityEnabled } from "@/domain/depot-crate-count-activity-visibility";
import { BrewerySurplusEmptyStock } from "@/components/brewery-surplus-empty-stock";
import { parseBrewerySurplusRead } from "@/domain/brewery-surplus-empty-stock";
import { canRunCrateCountRehearsal } from "@/domain/depot-crate-count-rehearsal";
import { CrateCountRehearsal } from "./crate-count-rehearsal";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession } from "@/lib/businesses/depot-page-session";
import { brewerySurplusRpc } from "@/lib/depot/brewery-surplus-empty-stock";
import { BrewerySurplusForm } from "./surplus-form";

export default async function StockEmptiesPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ page?: string | string[]; rehearseCount?: string | string[] }>;
}) {
  const [{ businessId }, { page: rawPage, rehearseCount }] = await Promise.all([params, searchParams]);
  const page = typeof rawPage === "string" && /^\d{1,6}$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1;
  const href = `/businesses/${businessId}/stock/empties`;
  if (!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (!user || authError) notFound();
  if (rehearseCount === "1" && user.id === process.env.DEPOTFLOW_CRATE_COUNT_E2E_OWNER && canRunCrateCountRehearsal({
    ci: process.env.GITHUB_ACTIONS, enabled: process.env.DEPOTFLOW_CRATE_COUNT_E2E,
    loopback: process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, businessId,
  })) {
    const crateTypeId = "a7310000-0000-4000-9000-000000000041";
    // Use the signed-in owner read policy on the exact synthetic crate.
    const [crate, stock] = await Promise.all([
      supabase.from("crate_types").select("name").eq("business_id", businessId)
        .eq("id", crateTypeId).eq("is_legacy", false).maybeSingle(),
      supabase.from("empty_crate_stock").select("quantity").eq("business_id", businessId)
        .eq("crate_type_id", crateTypeId).maybeSingle(),
    ]);
    if (crate.error || !crate.data || stock.error) notFound();
    return <CrateCountRehearsal depotId={businessId} ownerId={user.id}
      crateTypeId={crateTypeId} crateName={crate.data.name} quantity={stock.data?.quantity ?? 0} />;
  }
  const { data, error } = await brewerySurplusRpc(supabase)("owner_brewery_surplus_empty_stock", {
    p_business_id: businessId, p_include_returns: true, p_offset: (page - 1) * 20,
  });
  const snapshot = error ? null : parseBrewerySurplusRead(data);
  if (!snapshot) notFound();

  return <section className="mx-auto w-full max-w-2xl space-y-4 pb-8">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link href={`/businesses/${businessId}/stock`} className="depot-flow-control min-h-11">← Stock</Link>
      {countActivityEnabled()&&<Link href={href+"/count-history"} prefetch={false} className="depot-flow-control min-h-11">
        <CustomerIcon name="history" className="size-4"/> Count history
      </Link>}
    </div>
    <header>
      <h1 className="text-2xl font-extrabold">Add surplus empties</h1>
      <p className="mt-1 text-sm leading-6 text-[var(--review-muted)]">Add complete sets left over after settling a customer return. A complete set is a crate with all its empty bottles.</p>
    </header>
    {snapshot.returns.length > 0 ? <BrewerySurplusForm key={page} businessId={businessId} actorId={user.id} returns={snapshot.returns.slice(0, 20)} />
      : <p className="rounded-2xl border border-[var(--rule)] p-4 text-sm">No saved returns with complete sets left to review.</p>}
    {(page > 1 || snapshot.returns.length > 20) && <nav aria-label="Saved return pages" className="flex flex-wrap gap-2">
      {page > 1 && <Link href={`${href}?page=${page - 1}`} className="depot-flow-control min-h-11">Newer returns</Link>}
      {snapshot.returns.length > 20 && <Link href={`${href}?page=${page + 1}`} className="depot-flow-control min-h-11">Older returns</Link>}
    </nav>}
    <BrewerySurplusEmptyStock totals={snapshot.totals} />
  </section>;
}
