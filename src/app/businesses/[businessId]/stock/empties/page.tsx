import Link from "next/link";
import { notFound } from "next/navigation";
import { BrewerySurplusEmptyStock } from "@/components/brewery-surplus-empty-stock";
import { parseBrewerySurplusRead } from "@/domain/brewery-surplus-empty-stock";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession } from "@/lib/businesses/depot-page-session";
import { brewerySurplusRpc } from "@/lib/depot/brewery-surplus-empty-stock";
import { BrewerySurplusForm } from "./surplus-form";

export default async function StockEmptiesPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>; searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ businessId }, { page: rawPage }] = await Promise.all([params, searchParams]);
  const page = typeof rawPage === "string" && /^\d{1,6}$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1;
  const href = `/businesses/${businessId}/stock/empties`;
  if (!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (!user || authError) notFound();
  const { data, error } = await brewerySurplusRpc(supabase)("owner_brewery_surplus_empty_stock", {
    p_business_id: businessId, p_include_returns: true, p_offset: (page - 1) * 20,
  });
  const snapshot = error ? null : parseBrewerySurplusRead(data);
  if (!snapshot) notFound();

  return <section className="mx-auto w-full max-w-2xl space-y-4 pb-8">
    <Link href={`/businesses/${businessId}/stock`} className="depot-flow-control min-h-11">← Stock</Link>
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
