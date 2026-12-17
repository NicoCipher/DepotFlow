import { notFound, redirect } from "next/navigation";
import { canWriteMixedOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { saveBusinessSale, checkBusinessSale } from "@/app/businesses/[businessId]/sales/actions";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import MixedCartMobileFixture from "./mixed-cart-mobile-fixture";

/**
 * Copy into the disposable app only, next to the fixture component.
 * Not an application route in this checkout. A signed-in owner can exercise
 * the mixed test cart. The existing #463 mode stays read-only; the
 * independently enabled disposable database rehearsal can save only test sales.
 */
export default async function MixedCartSignedFixture({ params }: {
  params: Promise<{ businessId: string }>;
}) {
  if (
    process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
    process.env.NEXT_PUBLIC_SUPABASE_URL !== "http://127.0.0.1:54321"
  ) notFound();

  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");

  const memberships = await readDepotPageMemberships(supabase);
  if (memberships.error || !memberships.data?.some((business) =>
    business.business_id === businessId && business.member_kind === "owner" &&
    business.business_status === "active",
  )) notFound();

  const canWrite=canWriteMixedOriginalCheckoutRehearsal(
    process.env.DEPOTFLOW_MIXED_CHECKOUT_E2E, process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.GITHUB_ACTIONS,
    process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE, businessId,
  );
  const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Lagos",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  return <MixedCartMobileFixture key={`${user.id}:${businessId}`}
    authenticatedScope={{ ownerId: user.id, businessId }}
    signedWrite={canWrite?{date,saveAction:saveBusinessSale,checkAction:checkBusinessSale}:undefined} />;
}
