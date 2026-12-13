import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CustomerIcon } from "@/components/customer-icon";
import { isUuid } from "@/domain/ids";
import { isConfiguredPackingAccountDepot } from "@/domain/packing-account-access";
import { readRegisteredPackingCountPreview } from "@/domain/packing-physical-crate-count";
import { getDepotPageSession } from "@/lib/businesses/depot-page-session";
import { PackingCountRecovery } from "./paused-recovery";

export default async function RegisteredStockCountPreview({params}: {
  params:Promise<{businessId:string;crateTypeId:string}>;
}) {
  const {businessId,crateTypeId}=await params;
  if (!isUuid(crateTypeId) ||
    !isConfiguredPackingAccountDepot(businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT) ||
    !isConfiguredPackingAccountDepot(businessId,process.env.DEPOTFLOW_PACKING_COUNT_DEPOT)) notFound();
  const {supabase,user,authError}=await getDepotPageSession();
  if (authError||!user) notFound();
  const {data,error}=await (supabase as SupabaseClient).rpc("owner_review_registered_packing_count",{
    p_business:businessId,p_type:crateTypeId,
  });
  const preview=error?null:readRegisteredPackingCountPreview(data,businessId,crateTypeId);
  if (!preview) {
    // A known pause is recoverable, not a way around a failed or missing read.
    // The mode lookup never returns current stock and rechecks exact owner/type.
    if (error?.code !== "42501") notFound();
    const access=await (supabase as SupabaseClient).rpc("owner_registered_packing_count_access",{
      p_business:businessId,p_type:crateTypeId,
    });
    if (access.error || access.data !== "paused") notFound();
    return <section aria-label="Previous crate count" className="mx-auto w-full max-w-xl space-y-4 pb-8">
      <Link href={`/businesses/${businessId}/stock`} className="depot-flow-control min-h-11">← Stock</Link>
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <CustomerIcon name="crate" className="size-6 text-emerald-800"/> Crate count paused
      </h1>
      <PackingCountRecovery businessId={businessId} crateTypeId={crateTypeId} ownerId={user.id} paused/>
    </section>;
  }
  const writeSelected=isConfiguredPackingAccountDepot(businessId,process.env.DEPOTFLOW_PACKING_COUNT_WRITE_DEPOT);
  const writeAccess=writeSelected ? await (supabase as SupabaseClient).rpc("owner_registered_packing_count_access",{
    p_business:businessId,p_type:crateTypeId,
  }) : null;
  const writeReview=writeAccess?.data==="write" && !writeAccess.error ? preview : undefined;
  const number=(value:number)=>value.toLocaleString("en-NG");
  return <section aria-label="Physical crate count" className="mx-auto w-full max-w-xl space-y-4 pb-8">
    <Link href={`/businesses/${businessId}/stock`} className="depot-flow-control min-h-11">← Stock</Link>
    <header className="space-y-1">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold">
        <CustomerIcon name="crate" className="size-6 text-emerald-800"/> Physical crate count
      </h1>
      <p className="text-sm font-semibold">{preview.crateName} · <time dateTime={preview.businessDate}>{preview.businessDate}</time></p>
    </header>
    <dl className="divide-y divide-[var(--rule)] text-sm">
      <div className="flex justify-between gap-3 py-2"><dt>Physical crates on hand</dt>
        <dd className="font-bold tabular-nums">{number(preview.ordinary+preview.packing)}</dd></div>
      <div className="flex justify-between gap-3 py-2"><dt>Ordinary crate stock</dt>
        <dd className="font-semibold tabular-nums">{number(preview.ordinary)}</dd></div>
      <div className="flex justify-between gap-3 py-2"><dt>Bare crates set aside for packing</dt>
        <dd className="font-semibold tabular-nums">{number(preview.packing)}</dd></div>
    </dl>
    <PackingCountRecovery key={`${crateTypeId}:${preview.businessDate}:${preview.ordinaryRevision}:${preview.packingRevision}`}
      businessId={businessId} crateTypeId={crateTypeId} ownerId={user.id} writeReview={writeReview}/>
    <p className="text-sm text-[var(--review-muted)]">Complete sets (a crate with all its empty bottles) are tracked separately.{writeReview ? "" : " This is a preview; no stock is changed here."}</p>
  </section>;
}
