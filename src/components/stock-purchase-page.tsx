import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { currentProductImage } from "@/domain/product-images";
import { readDeliveryReceipt, type DeliveryProduct, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { createClient } from "@/lib/supabase/server";
import { CustomerIcon } from "@/components/customer-icon";
import { StockPurchase } from "@/components/stock-purchase";

export async function StockPurchasePage({ businessId, drink }: { businessId: string | null; drink?: string }) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (!user || authError) redirect("/sign-in");
  const prefix = businessId ? `/businesses/${businessId}` : "";
  const overview = await db.rpc("stock_delivery_overview", { p_business_id: businessId });
  const value = overview.data;
  const scope = value && typeof value === "object" && !Array.isArray(value) ? value.businessId : null;
  if (typeof scope === "string" && businessId && scope !== businessId) notFound();
  const recent = value && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.recent)
    ? value.recent.map(readDeliveryReceipt).filter((item): item is DeliveryReceipt => item !== null)
    : [];
  let products: DeliveryProduct[] = [];
  if (typeof scope === "string") {
    const [inventory, empties] = await Promise.all([
      db.from("products")
        .select("id,name,size,image_url,bottles_per_crate,crate_type_id,product_catalogue(image_path),crate_types!products_crate_type_id_fkey(name,pocket_count),stock!stock_product_id_fkey(total_bottles)")
        .eq("business_id", scope).eq("is_active", true).eq("bottles_returnable", true).order("name").order("id"),
      db.from("empty_crate_stock").select("crate_type_id,quantity").eq("business_id", scope),
    ]);
    if (inventory.error || empties.error) throw new Error("Couldn’t load the drinks and empty crates for this depot.");
    const counts = new Map(empties.data.map(row => [row.crate_type_id, row.quantity]));
    products = inventory.data
      .filter(p => p.crate_types && (!p.crate_types.pocket_count || p.crate_types.pocket_count === p.bottles_per_crate))
      .map(p => ({
        id: p.id, name: [p.name, p.size].filter(Boolean).join(" "), image: currentProductImage(p),
        crateTypeId: p.crate_type_id, crateName: p.crate_types.name, bottlesPerCrate: p.bottles_per_crate,
        stock: p.stock?.total_bottles ?? 0, empties: counts.get(p.crate_type_id) ?? 0,
      }));
  }
  return <section className="mx-auto max-w-2xl space-y-4 pb-8">
    <Link href={`${prefix}/stock`} className="depot-flow-control">
      <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
    </Link>
    <header className="space-y-1">
      <h1 className="text-2xl font-extrabold text-stone-950">Record purchase</h1>
      <p className="text-sm text-stone-600">Add the drinks you bought and what you paid per crate.</p>
    </header>
    {typeof scope !== "string" ? <p className="rounded-xl border bg-white p-4 text-sm">Purchases aren’t available for this depot yet.</p>
      : products.length === 0 ? <p className="rounded-xl border bg-white p-4 text-sm">No eligible crate drinks are set up for this depot.</p>
      : <>
        <p className="flex items-center gap-2 text-sm text-stone-600">
          <CustomerIcon name="crate" className="size-4 shrink-0" /> For full crates bought with matching empties.
        </p>
        <StockPurchase businessId={businessId} ownerId={user.id} products={products} today={businessDateInLagos()}
          initialProduct={drink} recent={recent} />
      </>}
  </section>;
}
