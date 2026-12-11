import type { ReactNode } from "react";
import { ShopNavigation } from "@/components/shop-navigation";
import { ShopPageFrame } from "@/components/shop-page-frame";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships, depotPageSalesAvailable, readDepotPageReturnAccess } from "@/lib/businesses/depot-page-session";

export default async function DepotShopLayout({ children, params }: {
  children: ReactNode; params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) return children;
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) return children;

  const { data: memberships, error } = await readDepotPageMemberships(supabase);
  const business = memberships?.find(membership => membership.business_id === businessId &&
    membership.member_kind === "owner" && membership.business_status === "active");
  if (error || !business) return children;
  // This shell only describes available navigation. Every destination still authorizes its own reads/writes.
  const [canSell, returns] = await Promise.all([
    depotPageSalesAvailable(supabase, businessId),
    readDepotPageReturnAccess(supabase, businessId),
  ]);
  const base = `/businesses/${businessId}`;
  return <div className="active-depot-shop flex min-w-0 flex-1 flex-col">
    <ShopNavigation depot={{ base, canSell, warmSalesCode: process.env.DEPOTFLOW_SALES_CODE_WARMUP === "true", startSalesCodeOnClick: process.env.DEPOTFLOW_SALES_CODE_ON_CLICK === "true", canViewReturns: !returns.error && returns.data === true }}/>
    <ShopPageFrame depot depotBrand={{ homePath: base, name: business.business_name }}>{children}</ShopPageFrame>
  </div>;
}
