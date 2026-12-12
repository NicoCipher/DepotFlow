import { requireOwner } from "@/lib/auth/owner";
import { PurchaseRecordsPage, type PurchaseRecordsQuery } from "@/components/purchase-records-page";

export default async function OriginalPurchaseRecords({searchParams}:{searchParams:Promise<PurchaseRecordsQuery>}) {
  return <PurchaseRecordsPage db={await requireOwner()} businessId={null} query={await searchParams} />;
}
