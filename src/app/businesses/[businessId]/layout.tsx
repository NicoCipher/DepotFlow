import type { ReactNode } from "react";
import { DepotMasthead } from "@/components/depot-masthead";
import { ShopNavigation } from "@/components/shop-navigation";
import { ShopPageFrame } from "@/components/shop-page-frame";
import { isUuid } from "@/domain/ids";
import { depotSalesAvailable } from "@/lib/businesses/sales-availability";
import { createClient } from "@/lib/supabase/server";

export default async function DepotShopLayout({ children, params }: {
  children: ReactNode; params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) return children;
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return children;

  const { data: memberships, error } = await supabase.rpc("list_my_businesses_for_setup");
  const business = memberships?.find(membership => membership.business_id === businessId &&
    membership.member_kind === "owner" && membership.business_status === "active");
  if (error || !business) return children;
  // This shell only describes available navigation. Every destination still authorizes its own reads/writes.
  const [canSell, returns] = await Promise.all([
    depotSalesAvailable(supabase, businessId),
    supabase.rpc("can_view_customer_deposit_returns", { p_business_id: businessId }),
  ]);
  return <div className="active-depot-shop flex min-w-0 flex-1 flex-col">
    <ShopNavigation depot={{ base: `/businesses/${businessId}`, canSell, canViewReturns: !returns.error && returns.data === true }}/>
    <ShopPageFrame depot>
      <header data-depot-page-brand="" className="mb-5 sm:hidden">
        <DepotMasthead name={business.business_name}/>
      </header>
      {children}
    </ShopPageFrame>
  </div>;
}
