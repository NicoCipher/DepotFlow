import Link from "next/link";
import { SuccessToast } from "@/components/success-toast";
import { StockOverview } from "@/components/stock-overview";
import { CustomerIcon } from "@/components/customer-icon";
import { requireOwner } from "@/lib/auth/owner";
import { currentProductImage } from "@/domain/product-images";
import { readOnHandEmpties } from "@/lib/depot/on-hand-empties";

export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; received?: string; counted?: string }>;
}) {
  const supabase = await requireOwner();
  const params = await searchParams;
  const page = Math.max(1, Math.min(10000, Number.parseInt(params.page ?? "1", 10) || 1));
  const profile = await supabase.from("shop_profile").select("name,business_id").eq("id", true).maybeSingle();
  if (profile.error || !profile.data) throw new Error("Could not verify which depot owns this stock.");
  const businessId = profile.data.business_id;
  const query = supabase.from("products")
    .select("id,business_id,name,size,image_url,bottles_returnable,bottles_per_crate,stock!stock_product_id_fkey(total_bottles),product_catalogue(image_path)", { count: "exact" })
    .eq("is_active", true).order("name").order("id").range((page - 1) * 30, page * 30 - 1);
  const [result, empties] = await Promise.all([
    businessId ? query.eq("business_id", businessId) : query.is("business_id", null),
    readOnHandEmpties(supabase, businessId),
  ]);
  if (result.error || result.data?.some(p => p.business_id !== businessId)) throw new Error("Could not verify this depot's current drinks.");
  const drinks = (result.data ?? []).map(p => ({ id: p.id, name: p.name, size: p.size, image: currentProductImage(p),
    stock: p.stock?.total_bottles ?? null, units: p.bottles_per_crate, returnable: p.bottles_returnable,
    receive: `/stock/receive?drink=${p.id}`, count: `/stock/count/${p.id}` }));
  return <>
    {params.received === "1" && <SuccessToast message="Stock received." />}
    {params.counted === "1" && <SuccessToast message="Current stock saved." />}
    <StockOverview name={profile.data.name} drinks={drinks} drinkCount={result.count ?? 0} crates={empties.crates} bottles={empties.bottles}
      emptiesLink="/empty-crates" actions={<>
        <Link href="/stock/receive" className="primary min-h-11 inline-flex items-center gap-2 px-4"><CustomerIcon name="crate" className="size-4" /> Record purchase</Link>
        <Link href="/stock/count" className="secondary min-h-11 inline-flex items-center px-4">Count stock</Link>
      </>}>
      <nav aria-label="Stock pages" className="flex flex-wrap gap-4 border-t border-[var(--rule)] px-3 py-3 text-sm font-semibold">
        {page > 1 && <Link href={`/stock?page=${page - 1}`}>Previous</Link>}
        {(result.count ?? 0) > page * 30 && <Link href={`/stock?page=${page + 1}`}>Next</Link>}
        {page === 1 && !drinks.length && <Link href="/products/new">Add drink</Link>}
        <Link href="/products?show=removed">Removed drinks</Link>
        <Link href="/activity?type=stock">Stock history</Link>
      </nav>
    </StockOverview>
  </>;
}
