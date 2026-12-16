import { notFound, redirect } from "next/navigation";
import { StockPurchasePage } from "@/components/stock-purchase-page";
import { isUuid } from "@/domain/ids";

export default async function DepotReceiveStockPage({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ drink?: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const { drink } = await searchParams;
  return <StockPurchasePage businessId={businessId} drink={drink} legacy={async () => {
    if (drink && isUuid(drink)) redirect(`/businesses/${businessId}/stock/receive/${drink}`);
    redirect(`/businesses/${businessId}/stock#receive-stock`);
  }} />;
}
