import type { SupabaseClient } from "@supabase/supabase-js";
import { parsePackingOptions } from "@/domain/packing-crate-selection";
import { EXACT_CHECKOUT_PRICE_VERSION } from "@/domain/exact-checkout-review";
import { readDepotCheckoutPriceVersion } from "@/lib/businesses/sales-availability";
import { getDepotPageSession, readDepotPageMemberships, readPageOriginalPilotAccess, readPageSalesReadiness } from "@/lib/businesses/depot-page-session";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isConfiguredPackingAccountDepot, isConfiguredPackingCombinedDepositsDepot, isConfiguredPackingSalesDepot } from "@/domain/packing-account-access";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { loadDepotCheckoutCatalogue } from "@/lib/businesses/checkout-catalogue";
import { BusinessCheckout } from "./business-checkout";
import { OriginalCheckoutRehearsal,PausedOriginalCheckoutRehearsal } from "./original-checkout-rehearsal";
import { canRehearsePackingChoice,canRehearseOriginalCheckout,canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";

export default async function BusinessSalesPage({params,searchParams}:{
  params:Promise<{businessId:string}>;
  searchParams:Promise<{rehearseOriginal?:string|string[];exactPricing?:string|string[];paused?:string|string[];packCrate?:string|string[]}>;
}) {
  const {businessId}=await params;
  if(!isUuid(businessId)) notFound();
  const { supabase, user, authError } = await getDepotPageSession();
  if(authError||!user) redirect("/sign-in?next=%2Fbusinesses");
  const {data:businesses,error:listError}=await readDepotPageMemberships(supabase);
  const sessionOwnerId=user.id;
  const accountDepotKey=sessionOwnerId+":"+businessId;
  const business=businesses?.find(item=>item.business_id===businessId&&item.member_kind==="owner"&&item.business_status==="active");
  if(listError||!business) notFound();


  const search=await searchParams;
  const rehearse=canRehearseOriginalCheckout(search.rehearseOriginal,
    process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,process.env.NEXT_PUBLIC_SUPABASE_URL);
  const allowSyntheticWrite=rehearse&&canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId);
  // The database is the release authority. Do not depend on a public
  // Vercel environment flag that can drift from the tenant write gate.
  const pilot=rehearse?"not_selected":await readPageOriginalPilotAccess(supabase,businessId);
  const registeredPackingRecovery=!rehearse &&
    isConfiguredPackingAccountDepot(businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT);
  const packingRequested=canRehearsePackingChoice(search.packCrate,allowSyntheticWrite,pilot==="ready");
  const readiness=pilot==="ready"?"ready":pilot==="paused"?"sales_off":pilot==="unavailable"?"recovery_unavailable":await readPageSalesReadiness(supabase,businessId);
  if (readiness !== "ready") {
    if(allowSyntheticWrite||pilot==="paused") return <PausedOriginalCheckoutRehearsal businessId={businessId} sessionOwnerId={sessionOwnerId}
      pilot={pilot==="paused"} registeredPackingRecovery={registeredPackingRecovery} packingRehearsal={packingRequested} key={accountDepotKey}/>;
    return (
      <section className="mx-auto w-full max-w-2xl space-y-5 pb-8">
        <Link href={`/businesses/${businessId}`} className="quiet-link">← Depot Home</Link>
        <header className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">{business.business_name} · Sales</p>
          <h1 className="text-2xl font-extrabold text-stone-950">Record a sale</h1>
        </header>
        <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4">
          {readiness === "recovery_unavailable" ? <>
            <h2 className="font-bold">New checkout is paused</h2>
            <p className="mt-2 text-sm text-stone-600">DepotFlow can’t check interrupted sales right now. If you already submitted a sale, keep its reference and don’t enter it again.</p>
          </> : <>
            <h2 className="font-bold">Business sales are not enabled yet</h2>
            <p className="mt-2 text-sm text-stone-600">This screen is staged. The separate database sales gate must be enabled before a sale can be recorded.</p>
          </>}
        </div>
        <BusinessCheckout key={accountDepotKey} businessId={businessId} sessionOwnerId={sessionOwnerId} />
      </section>
    );
  }

  function checkoutUnavailable(message: string) {
    if(pilot==="ready") return <><p role="alert">{message}</p><PausedOriginalCheckoutRehearsal businessId={businessId} sessionOwnerId={sessionOwnerId} pilot registeredPackingRecovery={registeredPackingRecovery}/></>;
    return <section className="mx-auto max-w-2xl space-y-5 pb-8">
      <Link href={`/businesses/${businessId}`} className="quiet-link">← Depot Home</Link>
      <h1 className="text-2xl font-extrabold">Record a sale</h1>
      <p role="alert">{message}</p>
      <BusinessCheckout key={accountDepotKey} businessId={businessId} sessionOwnerId={sessionOwnerId} />
    </section>;
  }

  const [checkout,liveExact]=await Promise.all([
    loadDepotCheckoutCatalogue(supabase,businessId),
    pilot==="ready" ? readDepotCheckoutPriceVersion(supabase,businessId) : null,
  ]);
  if(checkout.kind==="unavailable") return checkoutUnavailable(checkout.message);
  const {catalog,depositRates}=checkout;

  if(pilot==="ready"&&(!catalog.products.length||!catalog.customers.length))
    return checkoutUnavailable("Add available drinks and a customer before recording a sale.");
  const registeredPackingIssuance=pilot==="ready" && liveExact===EXACT_CHECKOUT_PRICE_VERSION &&
    isConfiguredPackingSalesDepot(businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT,process.env.DEPOTFLOW_PACKING_SALES_DEPOT);
  const registeredPackingCombinedDeposits=registeredPackingIssuance&&isConfiguredPackingCombinedDepositsDepot(
    businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT,process.env.DEPOTFLOW_PACKING_SALES_DEPOT,
    process.env.DEPOTFLOW_PACKING_COMBINED_DEPOSITS_DEPOT);
  const packingPreview = packingRequested||registeredPackingIssuance
    ? await (supabase as SupabaseClient).rpc("owner_packing_checkout_options",{p_business:businessId})
    : null;
  const packingPreviewOptions = packingPreview && !packingPreview.error
    ? parsePackingOptions(packingPreview.data)
    : undefined;
  if(rehearse||pilot==="ready") return <OriginalCheckoutRehearsal businessId={businessId} sessionOwnerId={sessionOwnerId}
    businessName={business.business_name} catalog={catalog} depositRates={depositRates}
    allowSyntheticWrite={allowSyntheticWrite}
    registeredPackingIssuance={registeredPackingIssuance} registeredPackingCombinedDeposits={registeredPackingCombinedDeposits} registeredPackingRecovery={registeredPackingRecovery} packingRehearsal={packingRequested} packingPreviewOptions={packingPreviewOptions} exactPriceVersion={liveExact ?? (allowSyntheticWrite&&search.exactPricing==="1"&&process.env.DEPOTFLOW_EXACT_CHECKOUT_E2E==="true" ? EXACT_CHECKOUT_PRICE_VERSION : undefined)} pilot={pilot==="ready"} initiallyShowPaused={pilot==="ready" && search.paused==="1"}/>;

  return <section className="mx-auto w-full max-w-2xl space-y-5 pb-8">
    <Link href={`/businesses/${businessId}`} className="quiet-link">← Depot Home</Link>
    <header className="space-y-2">
      <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">{business.business_name} · Sales</p>
      <h1 className="text-2xl font-extrabold text-stone-950">Record a sale</h1>
      <p className="text-sm leading-6 text-stone-600">This sale belongs only to {business.business_name}. Prices and stock are checked again when you save.</p>
    </header>
    <div className="flex flex-wrap gap-2">
      <Link href={`/businesses/${businessId}/stock`} className="secondary min-h-11 inline-flex items-center px-4">Current stock / receive</Link>
      <Link href={`/businesses/${businessId}/customers`} className="secondary min-h-11 inline-flex items-center px-4">Customers</Link>
    </div>
    {catalog.products.length===0||catalog.customers.length===0?<div className="rounded-2xl border border-stone-200 p-4">
      <h2 className="font-bold">This depot is not ready for sales</h2><p className="mt-2 text-sm text-stone-600">Add drinks, count their starting stock and register customers before recording a sale.</p>
      <Link href={"/businesses/" + businessId + "/drinks"} className="secondary mt-3 inline-flex min-h-11 items-center">Review drinks and stock</Link>
    </div>:null}
    <BusinessCheckout key={accountDepotKey} businessId={businessId} sessionOwnerId={sessionOwnerId}
      form={catalog.products.length>0&&catalog.customers.length>0?{businessDate:businessDateInLagos(),catalog,depositRates}:undefined} />
    <p className="text-xs leading-5 text-stone-500">First version limitations: full crates and loose bottles only; no partial crates, mixed payment or old-debt collection in the same checkout. Crate swaps follow this depot&apos;s configured rules. Different bottle types require an explicit accept or hold decision.</p>
  </section>;
}
