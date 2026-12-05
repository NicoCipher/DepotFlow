import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { OpeningPricesForm } from "@/components/opening-prices-form";
import { parseOpeningPriceDrafts } from "@/domain/depot-opening-prices";
import { loadOwnerAssortment } from "@/lib/businesses/setup";
import { createClient } from "@/lib/supabase/server";

export default async function OpeningPrices({params}: {params: Promise<{businessId:string}>}) {
  const {businessId}=await params;
  const setup=await loadOwnerAssortment(businessId);
  if (setup.state!=="ready") notFound();
  const db=await createClient();
  const result=await db.rpc("read_depot_opening_price_drafts",{p_business_id:businessId});
  const draft=result.error?null:parseOpeningPriceDrafts(result.data);
  const checklist=`/businesses/${businessId}/drinks`;
  return <section className="mx-auto max-w-xl space-y-4 pb-8">
    <Link href={checklist} className="depot-flow-control -ml-3"><CustomerIcon name="chevron" className="size-4 rotate-180"/> Setup checklist</Link>
    <header>
      <p className="text-sm font-semibold text-[var(--review-muted)]">{setup.name} · Depot setup</p>
      <h1 className="mt-1 text-2xl font-extrabold">Set prices</h1>
      <p className="mt-2 text-sm">Save prices for the drinks you sell. This won’t turn on sales or change stock.</p>
    </header>
    {draft ? <OpeningPricesForm businessId={businessId} initial={draft} checklist={checklist}/>
      : <p role="status" className="text-sm">Pricing isn’t available here yet. Your drink and return counts are still saved.</p>}
  </section>;
}
