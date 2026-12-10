import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { readDeliveryReceipt, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { createClient } from "@/lib/supabase/server";
import { CustomerIcon } from "@/components/customer-icon";
import { StockPurchase } from "@/components/stock-purchase";
import { purchaseProducts } from "@/lib/depot/stock-purchase-data";

export async function StockPurchasePage({ businessId, drink }: { businessId: string | null; drink?: string }) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (!user || authError) redirect("/sign-in");
  const prefix = businessId ? `/businesses/${businessId}` : "";
  const overview = await db.rpc("stock_delivery_overview", { p_business_id: businessId });
  const value = overview.data;
  const scope = value && typeof value === "object" && !Array.isArray(value) ? value.businessId : null;
  if (typeof scope === "string" && businessId && scope !== businessId) notFound();
  if (businessId && typeof scope !== "string") {
    const membership = await db.rpc("list_my_businesses_for_setup");
    if (membership.error || !membership.data?.some(row =>
      row.business_id === businessId && row.member_kind === "owner")) notFound();
  }
  const recent = value && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.recent)
    ? value.recent.map(readDeliveryReceipt).filter((item): item is DeliveryReceipt => item !== null)
    : [];
  const products = typeof scope === "string" ? await purchaseProducts(db, scope) : [];
  return <section className="mx-auto max-w-2xl space-y-4 pb-8">
    <Link href={`${prefix}/stock`} className="depot-flow-control">
      <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
    </Link>
    <header className="space-y-1">
      <h1 className="text-2xl font-extrabold text-stone-950">Record purchase</h1>
      <p className="text-sm text-stone-600">Add the drinks you bought and what you paid per crate.</p>
    </header>
    {typeof scope !== "string" ? <p className="rounded-xl border bg-white p-4 text-sm">Purchases aren’t available for this depot yet.</p>
      : products.length === 0 ? <p className="rounded-xl border bg-white p-4 text-sm">No drinks are set up for this depot yet.</p>
      : <>
        <p className="flex items-center gap-2 text-sm text-stone-600">
          <CustomerIcon name="crate" className="size-4 shrink-0" /> You can select drinks even when they’re out of stock.
        </p>
        <StockPurchase businessId={businessId} ownerId={user.id} products={products} today={businessDateInLagos()}
          initialProduct={drink} recent={recent} />
      </>}
  </section>;
}
