import { notFound } from "next/navigation";
import { StockPurchasePage } from "@/components/stock-purchase-page";
import { isUuid } from "@/domain/ids";

export default async function DepotReceiveStockPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ drink?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  return <StockPurchasePage businessId={businessId} drink={(await searchParams).drink} />;
}
