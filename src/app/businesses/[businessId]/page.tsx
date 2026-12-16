import { customerEmptiesRpc } from "@/lib/depot/customer-empties-access";
import { readSalePayments } from "@/lib/depot/sale-payments";
import { getDepotPageSession, readDepotPageMemberships, depotPageSalesAvailable, readPageOriginalPilotAccess } from "@/lib/businesses/depot-page-session";
import { DEPOT_HOME_STOCK_LIMIT, depotLowStockCount } from "@/domain/depot-low-stock-attention";
import { readDepotMissingRetailPrices } from "@/lib/businesses/depot-missing-retail-prices";
import { parseOwnerStartingStock } from "@/domain/owner-starting-stock";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { DepotDashboard } from "@/components/home-dashboard";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { summarizeDepotSalesDay } from "@/domain/depot-sales-day";
import { isUuid } from "@/domain/ids";
import { setupNeedsPhysicalCount, setupOpeningSnapshot } from "@/domain/opening-readiness";
import { resolvePhoneEnrollment } from "@/lib/phone-alerts/enrollment-authority";
import { PhoneAlertEnrollment } from "./phone-alert-enrollment";

export default async function DepotHome({ params }: {
  params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();

  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");

  const { data: memberships, error: membershipError } =
    await readDepotPageMemberships(supabase);
  const owned = (memberships ?? []).filter((item) => item.member_kind === "owner" &&
    (item.business_status === "setup" || item.business_status === "active"));
  const depot = owned.find((item) => item.business_id === businessId);
  if (membershipError || !depot) notFound();

  const base = `/businesses/${businessId}`;
  const settingUp = depot.business_status === "setup";
  if (!settingUp) {
    const now = new Date();
    const day = businessDateInLagos(now);
    const readPriceAttention = supabase.rpc.bind(supabase) as unknown as (
      name: "owner_depot_first_crate_price_count", args: { p_business_id: string }
    ) => PromiseLike<{ data: unknown; error: unknown }>;
    // Only after owner/depot authorization. Start totals in parallel, but
    // do not block operational shortcuts on these separate financial reads.
    const today = Promise.all([
      supabase.from("sales").select("business_id,total_amount,paid_amount", { count: "exact" })
        .eq("business_id", businessId).eq("business_date", day)
        .eq("receipt_status", "valid").limit(1000),
      readSalePayments(supabase, businessId, [], day),
    ]).then(([result, allocations]) => {
      // Never pass off a capped, partial or unverified result as a daily total.
      const checkout = result.error || allocations.failed ? null : summarizeDepotSalesDay(businessId, result.data, result.count);
      return checkout ? { ...checkout, paid: (Math.round(checkout.paid * 100) + (allocations.data?.dayAmount ?? 0) * 100) / 100 } : null;
    }).catch(() => null);
    const [canSell, receiving, payment, intake, originalAccess, firstPrices, retailPrices, lowStock] = await Promise.all([
      depotPageSalesAvailable(supabase, businessId),
      supabase.rpc("can_receive_business_stock", { p_business_id: businessId }),
      supabase.rpc("can_record_business_customer_payment", { p_business_id: businessId }),
      customerEmptiesRpc(supabase)("can_record_customer_empty_intake", { p_business_id: businessId }),
      readPageOriginalPilotAccess(supabase, businessId),
      readPriceAttention("owner_depot_first_crate_price_count", { p_business_id: businessId }),
      readDepotMissingRetailPrices(supabase, businessId),
      supabase.from("products")
        .select("id,business_id,is_active,bottles_returnable,bottles_per_crate,stock!stock_product_id_fkey(product_id,total_bottles)", { count: "exact" })
        .eq("business_id", businessId).eq("is_active", true).eq("bottles_returnable", true)
        .order("id").limit(DEPOT_HOME_STOCK_LIMIT),
    ]);
    const dayLabel = new Intl.DateTimeFormat("en-NG", {
      timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long",
    }).format(now);
    const dashboard = <DepotDashboard businessId={businessId} businessName={depot.business_name} canSell={canSell} ownerId={user.id} canResume={originalAccess === "ready"}
      canSwitch={owned.length > 1} dayLabel={dayLabel} today={today}
      firstPriceCount={!firstPrices.error && typeof firstPrices.data === "number" && Number.isSafeInteger(firstPrices.data) && firstPrices.data > 0 ? firstPrices.data : 0}
      retailPriceCount={retailPrices?.length ?? 0}
      lowStockCount={lowStock.error ? null : depotLowStockCount(businessId, lowStock.data, lowStock.count)}
      canReceive={!receiving.error && receiving.data === true}
      canPay={!payment.error && payment.data === true}
      canIntake={!intake.error && intake.data === true} />;
    const enrollment = await resolvePhoneEnrollment("home", businessId);
    return enrollment ? <>{dashboard}<PhoneAlertEnrollment depotId={businessId}
      applicationServerKey={enrollment.scope.applicationServerKey} initiallyOn={enrollment.scope.state==="on"}/></> : dashboard;
  }
  // Keep Home's shortcut read-only. Stock independently checks setup and count permissions.
  const [preview, stockHandoff] = await Promise.all([supabase.rpc("preview_business_opening_readiness", { p_business_id: businessId }),
      supabase.rpc("owner_starting_stock", { p_business_id: businessId })]);
  const startingStock = stockHandoff && !stockHandoff.error ? parseOwnerStartingStock(stockHandoff.data,businessId) : null;
  const opening = preview && !preview.error ? setupOpeningSnapshot(preview.data, businessId) : null;
  // Keep the checklist as the fallback for incomplete or uncertain readiness, and for review.
  const countNext = !startingStock && opening?.technicalChecklistComplete === false &&
    opening.physicalOpening?.changedAfterOpening === 0 && setupNeedsPhysicalCount(opening);
  const action = startingStock?.state === "posted"
      ? { href: `${base}/drinks`, title: "Continue setup", note: "Your starting stock is posted. The checklist shows what’s done and what’s next." }
      : startingStock?.state === "ready"
      ? { href: `${base}/drinks`, title: "Continue setup", note: "Your counts and prices are saved. Open the checklist to review and post starting stock." }
      : countNext
      ? { href: `${base}/stock`, title: "Count what’s on hand", note: "Start with the drinks and empties you can count today." }
      : { href: `${base}/drinks`, title: "Continue setup", note: "Set up drinks, stock and customer opening balances at your own pace." };
  const shortcuts = [
    { href: `${base}/customers`, label: "Customers", note: "Customers and balances", icon: "person" },
    { href: `${base}/stock`, label: "Stock", note: "Drinks and empties", icon: "crate" },
    { href: `${base}/deposit-prices`, label: "Deposit prices", note: "Prices for missing crates and bottles", icon: "return" },
  ] as const;

  return (
    <section className="depot-picker mx-auto w-full max-w-5xl min-w-0 space-y-5 pb-8 pt-5 sm:space-y-7 sm:pt-8">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="depot-picker-heading">Depot Home</p>
          <h1 className="mt-2 break-words text-[clamp(2rem,5vw,3.25rem)] font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere]">
            {depot.business_name}
          </h1>
          <p className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold bg-amber-50 text-amber-900`}>
            <CustomerIcon name="attention" className="size-4" />
            {startingStock?.state === "posted" ? "Starting stock posted" : "Setup in progress"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/businesses" className="depot-flow-control -ml-3 md:ml-0">
            <CustomerIcon name="depot" className="size-4" />
            {owned.length > 1 ? "Switch depot" : "Your depots"}
          </Link>
        </div>
      </header>

      <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="rounded-3xl bg-[#084b39] p-5 text-white sm:p-7">
            <span className="mb-3 grid size-10 place-items-center rounded-xl border border-white/20 bg-white/10">
              <CustomerIcon name={countNext ? "crate" : "clipboard"} />
            </span>
            <h2 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {countNext ? "Next in setup" : "Get your depot ready"}
            </h2>
            <p className="mt-2 max-w-sm text-sm leading-6 text-emerald-100">{action.note}</p>
            <Link href={action.href} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl bg-white px-4 font-extrabold text-[#084b39] no-underline hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              {action.title} <CustomerIcon name="arrow" className="size-4" />
            </Link>
            {countNext && (
              <div className="mt-2">
                <Link href={`${base}/drinks`} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-bold text-white no-underline hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                  <CustomerIcon name="clipboard" className="size-4" /> Setup checklist
                </Link>
              </div>
            )}
          </div>


        <section aria-labelledby="depot-shortcuts" className="min-w-0">
          <h2 id="depot-shortcuts" className="mb-3 text-lg font-extrabold">Quick actions</h2>
          <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-1 xl:grid-cols-2">
            {shortcuts.map(({ href, label, note, icon }) => (
              <Link key={href} href={href} className="depot-focus-card flex min-w-0 items-start gap-3 rounded-2xl border p-4">
                <span className="depot-focus-icon grid size-9 shrink-0 place-items-center rounded-lg">
                  <CustomerIcon name={icon} className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block font-extrabold">{label}</span>
                  <span className="mt-1 block text-sm leading-5 text-stone-600">{note}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}
