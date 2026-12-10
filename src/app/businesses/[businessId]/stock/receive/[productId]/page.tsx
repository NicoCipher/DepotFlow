import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";

export default async function DepotDrinkReceivingLink({ params }: {
  params: Promise<{ businessId: string; productId: string }>;
}) {
  const { businessId, productId } = await params;
  if (!isUuid(businessId) || !isUuid(productId)) notFound();
  redirect(`/businesses/${businessId}/stock/receive?drink=${productId}`);
}
