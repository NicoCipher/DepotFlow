import Link from "next/link";
import { notFound } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { parseEmptySetReview } from "@/domain/owner-empty-set-submit";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { ownerEmptySetsRpc } from "@/lib/depot/owner-empty-set-assembly";
import { OwnerEmptySetForm } from "./form";

export default async function OwnerEmptySetPage({params}: {params:Promise<{businessId:string;productId:string}>}) {
  const {businessId,productId}=await params;
  if (!isUuid(businessId) || !isUuid(productId)) notFound();
  const {supabase,user,authError}=await getDepotPageSession();
  if (!user || authError) notFound();
  const membership=await readDepotPageMemberships(supabase);
  if (membership.error || !membership.data?.some(row => row.business_id===businessId &&
      row.business_status==="active" && row.member_kind==="owner")) notFound();
  const {data,error}=await ownerEmptySetsRpc(supabase)("review_owner_empty_set_assembly", {
    p_business:businessId,p_product:productId,
  });
  // Keep recovery available for an existing request even when review is paused.
  const review=error ? null : parseEmptySetReview(data,productId);
  return <main className="mx-auto w-full max-w-xl space-y-4 pb-10">
    <Link href={`/businesses/${businessId}/stock/empties`} className="depot-flow-control min-h-11">Empty Crates</Link>
    <h1 className="text-2xl font-extrabold">Pack empty sets</h1>
    <OwnerEmptySetForm key={`${user.id}:${businessId}:${productId}`} actor={user.id} businessId={businessId}
      productId={productId} review={review}/>
  </main>;
}
