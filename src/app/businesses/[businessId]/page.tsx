import { parseOwnerStartingStock } from "@/domain/owner-starting-stock";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { SaleIcon } from "@/components/sale-icon";
import { isUuid } from "@/domain/ids";
import { setupNeedsPhysicalCount, setupOpeningSnapshot } from "@/domain/opening-readiness";
import { depotSalesAvailable } from "@/lib/businesses/sales-availability";
import { createClient } from "@/lib/supabase/server";

export default async function DepotHome({ params }: {
  params: Promise<{ businessId: string }>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");

  const { data: memberships, error: membershipError } =
    await supabase.rpc("list_my_businesses_for_setup");
  const owned = (memberships ?? []).filter((item) => item.member_kind === "owner" &&
    (item.business_status === "setup" || item.business_status === "active"));
  const depot = owned.find((item) => item.business_id === businessId);
  if (membershipError || !depot) notFound();

  const base = `/businesses/${businessId}`;
  const settingUp = depot.business_status === "setup";
  const canSell = !settingUp && await depotSalesAvailable(supabase, businessId);
  // Keep Home's shortcut read-only. Stock independently checks setup and count permissions.
  const [preview, stockHandoff] = settingUp
    ? await Promise.all([supabase.rpc("preview_business_opening_readiness", { p_business_id: businessId }),
      supabase.rpc("owner_starting_stock", { p_business_id: businessId })])
    : [null, null];
  const startingStock = stockHandoff && !stockHandoff.error ? parseOwnerStartingStock(stockHandoff.data,businessId) : null;
  const opening = preview && !preview.error ? setupOpeningSnapshot(preview.data, businessId) : null;
  // Keep the checklist as the fallback for incomplete or uncertain readiness, and for review.
  const countNext = !startingStock && opening?.technicalChecklistComplete === false &&
    opening.physicalOpening?.changedAfterOpening === 0 && setupNeedsPhysicalCount(opening);
  const action = settingUp
    ? startingStock?.state === "posted"
      ? { href: `${base}/drinks`, title: "Continue setup", note: "Your starting stock is posted. The checklist shows what’s done and what’s next." }
      : startingStock?.state === "ready"
      ? { href: `${base}/drinks`, title: "Continue setup", note: "Your counts and prices are saved. Open the checklist to review and post starting stock." }
      : countNext
      ? { href: `${base}/stock`, title: "Count what’s on hand", note: "Start with the drinks and empties you can count today." }
      : { href: `${base}/drinks`, title: "Continue setup", note: "Set up drinks, stock and customer opening balances at your own pace." }
    : canSell
      ? { href: `${base}/sales`, title: "Record a sale", note: "Choose a customer, add their drinks and take payment." }
      : null;
  const shortcuts = [
    { href: `${base}/customers`, label: "Customers", note: "Customers and balances", icon: "person" },
    { href: `${base}/stock`, label: "Stock", note: settingUp ? "Drinks and empties" : "See drinks and empties on hand", icon: "crate" },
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
          <p className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${settingUp ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
            <CustomerIcon name={settingUp ? "attention" : "check"} className="size-4" />
            {settingUp ? startingStock?.state === "posted" ? "Starting stock posted" : "Setup in progress" : "Active depot"}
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
        {action ? (
          <div className="rounded-3xl bg-[#084b39] p-5 text-white sm:p-7">
            <span className="mb-3 grid size-10 place-items-center rounded-xl border border-white/20 bg-white/10">
              {settingUp ? <CustomerIcon name={countNext ? "crate" : "clipboard"} /> : <SaleIcon name="bag" />}
            </span>
            <h2 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {settingUp ? (countNext ? "Next in setup" : "Get your depot ready") : "Ready for your next sale?"}
            </h2>
            <p className="mt-2 max-w-sm text-sm leading-6 text-emerald-100">{action.note}</p>
            <Link href={action.href} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl bg-white px-4 font-extrabold text-[#084b39] no-underline hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              {action.title} <CustomerIcon name="arrow" className="size-4" />
            </Link>
            {settingUp && countNext && (
              <div className="mt-2">
                <Link href={`${base}/drinks`} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-bold text-white no-underline hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
                  <CustomerIcon name="clipboard" className="size-4" /> Setup checklist
                </Link>
              </div>
            )}
          </div>
        ) : (
          <div className="depot-focus-card rounded-3xl border p-5 sm:p-7">
            <CustomerIcon name="attention" className="mb-4 size-6" />
            <h2 className="text-xl font-extrabold">Sales aren’t available yet</h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">
              You can still open this depot’s customers and stock.
            </p>
          </div>
        )}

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
