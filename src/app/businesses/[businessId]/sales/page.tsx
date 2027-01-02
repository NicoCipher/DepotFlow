import { readDepotLooseRetailAvailability, readMixedPreviousBalanceAvailability } from "@/lib/businesses/sales-availability";
import { readDepotDepositAgreementAvailability,readCombinedCarryDepositAvailability } from "@/lib/businesses/sales-availability";
import { EXACT_CHECKOUT_PRICE_VERSION } from "@/domain/exact-checkout-review";
import { readDepotCheckoutPriceVersion,readDepotIssuedCrateCapability,readDepotIssuedCrateExactAvailability,readEmptiesSettlementAvailability,readSplitOwedEmptiesAvailability,readBareCrateCheckoutAvailability,readExtraEmptiesCheckoutAvailability,readOrdinaryBareCrateCheckoutAvailability } from "@/lib/businesses/sales-availability";
import { getDepotPageSession, readDepotPageMemberships, readPageOriginalPilotAccess, readPageSalesReadiness } from "@/lib/businesses/depot-page-session";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { loadDepotCheckoutCatalogue } from "@/lib/businesses/checkout-catalogue";
import { SaleFeedback } from "@/components/sale-feedback";
import { BusinessCheckout } from "./business-checkout";
import { OriginalCheckoutRehearsal,PausedOriginalCheckoutRehearsal } from "./original-checkout-rehearsal";
import { canRehearseOriginalCheckout,canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";

export default async function BusinessSalesPage({params,searchParams}:{
  params:Promise<{businessId:string}>;
  searchParams:Promise<{rehearseOriginal?:string|string[];exactPricing?:string|string[];paused?:string|string[]}>;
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
  const readiness=pilot==="ready"?"ready":pilot==="paused"?"sales_off":pilot==="unavailable"?"recovery_unavailable":await readPageSalesReadiness(supabase,businessId);
  if (readiness !== "ready") {
    if(allowSyntheticWrite||pilot==="paused") return <PausedOriginalCheckoutRehearsal businessId={businessId} sessionOwnerId={sessionOwnerId}
      pilot={pilot==="paused"} key={accountDepotKey}/>;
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
    if(pilot==="ready") return <><SaleFeedback title="Can’t open checkout" tone="warning"><p>{message}</p></SaleFeedback><PausedOriginalCheckoutRehearsal businessId={businessId} sessionOwnerId={sessionOwnerId} pilot/></>;
    return <section className="mx-auto max-w-2xl space-y-5 pb-8">
      <Link href={`/businesses/${businessId}`} className="quiet-link">← Depot Home</Link>
      <h1 className="text-2xl font-extrabold">Record a sale</h1>
      <SaleFeedback title="Can’t open checkout" tone="warning"><p>{message}</p></SaleFeedback>
      <BusinessCheckout key={accountDepotKey} businessId={businessId} sessionOwnerId={sessionOwnerId} />
    </section>;
  }

  const [checkout,liveExact,optionalDepositEnabled,issuedRelease,splitOwedEmptiesEnabled,bareCratesEnabled,extraEmptiesEnabled,ordinaryBareCratesEnabled,depositAgreementEnabled,combinedCarryDepositEnabled,mixedPreviousBalanceEnabled,looseRetailPriceEnabled]=await Promise.all([
    loadDepotCheckoutCatalogue(supabase,businessId),
    pilot==="ready" ? readDepotCheckoutPriceVersion(supabase,businessId) : null,
    readEmptiesSettlementAvailability(supabase,businessId),
    pilot==="ready" && !rehearse ? readDepotIssuedCrateCapability(supabase,businessId) : null,
    pilot==="ready" && !rehearse ? readSplitOwedEmptiesAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readBareCrateCheckoutAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readExtraEmptiesCheckoutAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readOrdinaryBareCrateCheckoutAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readDepotDepositAgreementAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readCombinedCarryDepositAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readMixedPreviousBalanceAvailability(supabase,businessId) : false,
    pilot==="ready" && !rehearse ? readDepotLooseRetailAvailability(supabase,businessId) : false,
  ]);
  if(checkout.kind==="unavailable") return checkoutUnavailable(checkout.message);
  const {catalog,depositRates}=checkout;

  if(pilot==="ready"&&(!catalog.products.length||!catalog.customers.length))
    return checkoutUnavailable("Add available drinks and a customer before recording a sale.");
  const releaseCrates=pilot==="ready" && !rehearse && optionalDepositEnabled &&
    (liveExact===null ? issuedRelease?.canRecord===true
      : await readDepotIssuedCrateExactAvailability(supabase,businessId,liveExact));
  const issuedStock=(releaseCrates||bareCratesEnabled||ordinaryBareCratesEnabled) ? await supabase.from("empty_crate_stock")
    .select("crate_type_id,quantity,crate_types!empty_crate_stock_crate_type_id_fkey(name,pocket_count,empty_family,business_id,is_legacy)")
    .eq("business_id",businessId).gt("quantity",0) : undefined;
  const issuedCrates=issuedStock?.data?.flatMap(row=>{
    const c=row.crate_types;
    return row.crate_type_id&&c&&c.business_id===businessId&&!c.is_legacy&&c.pocket_count&&c.empty_family
      ? [{crateTypeId:row.crate_type_id,pocketCount:c.pocket_count,family:c.empty_family,observedStock:row.quantity,name:c.name}]
      : [];
  });
  if(rehearse||pilot==="ready") return <OriginalCheckoutRehearsal businessId={businessId} sessionOwnerId={sessionOwnerId}
    businessName={business.business_name} catalog={catalog} depositRates={depositRates}
    allowSyntheticWrite={allowSyntheticWrite} issuedCrates={releaseCrates&&!issuedStock?.error&&issuedCrates?.length?issuedCrates:undefined} bareCrates={(bareCratesEnabled||ordinaryBareCratesEnabled)&&!issuedStock?.error?issuedCrates:undefined} ordinaryBareCratesEnabled={ordinaryBareCratesEnabled} combinedCarryDepositEnabled={combinedCarryDepositEnabled} mixedPreviousBalanceEnabled={mixedPreviousBalanceEnabled} looseRetailPriceEnabled={looseRetailPriceEnabled} optionalDepositEnabled={optionalDepositEnabled} depositAgreementEnabled={depositAgreementEnabled} splitOwedEmptiesEnabled={splitOwedEmptiesEnabled} extraEmptiesEnabled={extraEmptiesEnabled} exactPriceVersion={liveExact ?? (allowSyntheticWrite&&search.exactPricing==="1"&&process.env.DEPOTFLOW_EXACT_CHECKOUT_E2E==="true" ? EXACT_CHECKOUT_PRICE_VERSION : undefined)} pilot={pilot==="ready"} initiallyShowPaused={pilot==="ready" && search.paused==="1"}/>;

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
      form={catalog.products.length>0&&catalog.customers.length>0?{businessDate:businessDateInLagos(),catalog,depositRates,optionalEmptiesChoices:optionalDepositEnabled}:undefined} />
    <p className="text-xs leading-5 text-stone-500">First version limitations: full crates and loose bottles only; no partial crates, mixed payment or old-debt collection in the same checkout. Crate swaps follow this depot&apos;s configured rules. Different bottle types require an explicit accept or hold decision.</p>
  </section>;
}
