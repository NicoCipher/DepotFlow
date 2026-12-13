import Link from "next/link";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { readDeliveryAttempt, readDeliveryReceipt, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { createClient } from "@/lib/supabase/server";
import { CustomerIcon } from "@/components/customer-icon";
import { StockPurchase } from "@/components/stock-purchase";
import { purchaseCatalogueChoices, purchaseOptionsLoader, purchaseProducts } from "@/lib/depot/stock-purchase-data";

export async function StockPurchasePage({ businessId, drink, legacy }: { businessId: string | null; drink?: string; legacy?: () => Promise<ReactNode> }) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (!user || authError) redirect("/sign-in");
  const prefix = businessId ? `/businesses/${businessId}` : "";
  const [overview, recovery] = await Promise.all([
    db.rpc("stock_delivery_overview", { p_business_id: businessId }),
    db.rpc("stock_delivery_attempt", { p_business_id: businessId }),
  ]);
  const attempt = readDeliveryAttempt(recovery.data);
  if (legacy && (overview.error?.code === "PGRST202" || overview.error?.code === "42883")) return legacy();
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
  const returned = value && typeof value === "object" && !Array.isArray(value) ? value.returnedCrateStock : null;
  const nb = returned && typeof returned === "object" && !Array.isArray(returned) ? returned.NB : null;
  const nbAvailable = typeof nb === "number" && Number.isSafeInteger(nb) && nb>0 ? nb : 0;
  const purchaseOptions = purchaseOptionsLoader(db, businessId);
  const [products, catalogue] = typeof scope === "string" ? await Promise.all([
    purchaseProducts(db, scope, value && typeof value === "object" && !Array.isArray(value) ? value.returnedCrateStock : undefined, businessId !== null, purchaseOptions),
    !attempt && !recovery.error ? purchaseCatalogueChoices(db, businessId, purchaseOptions) : Promise.resolve(null),
  ]) : [[], null];
  return <section className="mx-auto max-w-2xl space-y-4 pb-8">
    <Link href={`${prefix}/stock`} className="depot-flow-control">
      <CustomerIcon name="chevron" className="size-4 rotate-180" /> Stock
    </Link>
    <header className="space-y-1">
      <h1 className="text-2xl font-extrabold text-stone-950">Record purchase</h1>
    </header>
    {attempt ? <StockPurchase key={user.id + ":" + scope} businessId={businessId} ownerId={user.id} products={products} today={businessDateInLagos()}
      recent={recent} initialAttempt={attempt} /> : recovery.error && typeof scope === "string"
      ? <p className="rounded-xl border bg-white p-4 text-sm">Couldn’t check for an unfinished purchase. Reload before entering it again.</p>
      : typeof scope !== "string" ? <p className="rounded-xl border bg-white p-4 text-sm">Purchases aren’t available for this depot yet.</p>
      : products.length === 0 && !catalogue?.length ? <p className="rounded-xl border bg-white p-4 text-sm">No drinks are set up for this depot yet.</p>
      : <>
        <StockPurchase key={user.id + ":" + scope} businessId={businessId} ownerId={user.id} products={products} today={businessDateInLagos()}
          initialProduct={drink} recent={recent} catalogue={catalogue} nbAvailable={nbAvailable} />
      </>}
  </section>;
}
