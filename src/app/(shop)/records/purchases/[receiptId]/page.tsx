import { notFound } from "next/navigation";
import { requireOwner } from "@/lib/auth/owner";
import { isUuid } from "@/domain/ids";
import { purchaseReceiptLinksEnabled, SavedPurchaseReceiptPage } from "@/components/purchase-records-page";

export default async function LegacySavedPurchaseReceipt({params,searchParams}:{
  params:Promise<{receiptId:string}>;
  searchParams:Promise<{day?:string}>;
}) {
  const [{receiptId},{day}]=await Promise.all([params,searchParams]);
  if (!purchaseReceiptLinksEnabled()||!isUuid(receiptId)) notFound();
  return <SavedPurchaseReceiptPage db={await requireOwner()} businessId={null} receiptId={receiptId} day={day}/>;
}
