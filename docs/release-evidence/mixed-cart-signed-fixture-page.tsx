import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import MixedCartMobileFixture from "./mixed-cart-mobile-fixture";

/**
 * Copy into the disposable app only, next to the fixture component.
 * Not an application route in this checkout. A signed-in owner can exercise
 * the mixed test cart, but this page deliberately exposes no sale write.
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

  return <MixedCartMobileFixture key={`${user.id}:${businessId}`}
    authenticatedScope={{ ownerId: user.id, businessId }} />;
}
