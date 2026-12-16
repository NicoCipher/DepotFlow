import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import { purchaseReceiptLinksEnabled, SavedPurchaseReceiptPage } from "@/components/purchase-records-page";

export default async function DepotSavedPurchaseReceipt({params,searchParams}:{
  params:Promise<{businessId:string;receiptId:string}>;
  searchParams:Promise<{day?:string}>;
}) {
  const [{businessId,receiptId},{day}]=await Promise.all([params,searchParams]);
  if (!purchaseReceiptLinksEnabled()||!isUuid(businessId)||!isUuid(receiptId)) notFound();
  const {supabase,user,authError}=await getDepotPageSession();
  if (authError||!user) redirect("/sign-in?next="+encodeURIComponent("/businesses/"+businessId+"/records/purchases/"+receiptId));
  const {data,error}=await readDepotPageMemberships(supabase);
  if (error||!data?.some(row=>row.business_id===businessId&&row.member_kind==="owner"&&row.business_status==="active")) notFound();
  return <SavedPurchaseReceiptPage db={supabase} businessId={businessId} receiptId={receiptId} day={day}/>;
}
