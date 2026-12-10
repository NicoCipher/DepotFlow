import { StockPurchasePage } from "@/components/stock-purchase-page";

export default async function ReceiveStockPage({
  searchParams,
}: {
  searchParams: Promise<{ drink?: string }>;
}) {
  return <StockPurchasePage businessId={null} drink={(await searchParams).drink} />;
}
