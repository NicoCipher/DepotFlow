import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { PurchaseRecordsPage, type PurchaseRecordsQuery } from "@/components/purchase-records-page";

export default async function ScopedPurchaseRecords({params,searchParams}:{params:Promise<{businessId:string}>;searchParams:Promise<PurchaseRecordsQuery>}) {
  const [{businessId},query]=await Promise.all([params,searchParams]);
  if (!isUuid(businessId)) notFound();
  const {supabase,user,authError}=await getDepotPageSession();
  if (authError||!user) redirect(`/sign-in?next=${encodeURIComponent(`/businesses/${businessId}/records/purchases`)}`);
  const {data,error}=await readDepotPageMemberships(supabase);
  if (error||!data?.some(row=>row.business_id===businessId&&row.member_kind==="owner"&&row.business_status==="active")) notFound();
  return <PurchaseRecordsPage db={supabase} businessId={businessId} query={query} />;
}
