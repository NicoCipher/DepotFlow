import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";

export default async function LegacyDrinkReceivingLink({ params }: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  redirect(`/stock/receive?drink=${id}`);
}
