import { redirect, notFound } from "next/navigation";
import { DepotDepositPricesView } from "@/components/depot-deposit-prices-view";
import { readDepotDepositPriceSettings } from "@/domain/depot-deposit-price-settings";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";
import { saveDepositPrice } from "./actions";

export default async function DepositPrices({ params, searchParams }: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const [{ businessId },{ status }] = await Promise.all([params,searchParams]);
  if (!isUuid(businessId)) notFound();
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");
  const { data: memberships, error: memberError } = await supabase.rpc("list_my_businesses_for_setup");
  const depot = memberships?.find(m => m.business_id === businessId && m.member_kind === "owner" && (m.business_status === "setup" || m.business_status === "active"));
  if (memberError || !depot) notFound();
  const { data, error } = await supabase.rpc("owner_depot_deposit_price_settings", { p_business_id: businessId });
  if (error?.code === "42501") notFound();
  const settings = error ? null : readDepotDepositPriceSettings(data);
  return <DepotDepositPricesView businessId={businessId} depotName={depot.business_name}
    settings={settings} status={status} savePriceAction={saveDepositPrice} />;
}
