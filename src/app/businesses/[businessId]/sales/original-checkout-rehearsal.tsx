"use client";
import Link from "next/link";
import { useMemo,useState,useTransition } from "react";
import { useSaleDrafts } from "@/components/sale-draft-session";
import { WALK_IN } from "@/domain/walk-in-sale";
import { isUuid } from "@/domain/ids";
import { rememberBlockedRetailPrice } from "../prices/manage/actions";
import { CheckoutScreen } from "@/components/sale-builder";
import type { ExactCheckoutPriceVersion } from "@/domain/exact-checkout-review";
import type { CheckoutRuntime } from "@/components/checkout-runtime";
import { expectedLooseRetailItems } from "@/domain/loose-retail-receipt";
import { expectedMixedPreviousBalancePayment } from "@/domain/shared-depot-checkout";
import { requestSharedDepotBalance,requestSharedDepotReview } from "@/domain/shared-depot-review";
import type { SaleCatalog } from "@/domain/sale-builder";
import type { CheckoutDepositRates } from "@/domain/checkout-deposit";
import { closeMissingIssuedCrateSale, recoverIssuedCrateSale, saveIssuedCrateSale } from "./issued-crate-actions";
import { previewCheckoutOlderEmpties, recoverExtraEmptiesDepotSale, saveExtraEmptiesDepotSale } from "./extra-empties-actions";
import { saveOriginalCheckoutRehearsal,recoverOriginalCheckoutRehearsal,saveOriginalDepotPilotSale,recoverOriginalDepotPilotSale,closeMissingOriginalDepotPilotSale,recoverBareCrateDepotSale,closeMissingBareCrateDepotSale } from "./shared-checkout-actions";

export function OriginalCheckoutRehearsal({businessId,sessionOwnerId,businessName,catalog,depositRates,allowSyntheticWrite,pilot=false,exactPriceVersion,initiallyShowPaused=false,optionalDepositEnabled=false,depositAgreementEnabled=false,splitOwedEmptiesEnabled=false,extraEmptiesEnabled=false,issuedCrates,bareCrates,ordinaryBareCratesEnabled=false,combinedCarryDepositEnabled=false,mixedPreviousBalanceEnabled=false,looseRetailPriceEnabled=false}:{
  businessId:string;sessionOwnerId:string;businessName:string;catalog:SaleCatalog;depositRates:CheckoutDepositRates|null;allowSyntheticWrite:boolean;optionalDepositEnabled?:boolean;depositAgreementEnabled?:boolean;splitOwedEmptiesEnabled?:boolean;extraEmptiesEnabled?:boolean;pilot?:boolean;exactPriceVersion?:ExactCheckoutPriceVersion|null;initiallyShowPaused?:boolean;issuedCrates?:CheckoutRuntime["issuedCrates"];bareCrates?:CheckoutRuntime["bareCrates"];ordinaryBareCratesEnabled?:boolean;combinedCarryDepositEnabled?:boolean;mixedPreviousBalanceEnabled?:boolean;looseRetailPriceEnabled?:boolean;
}) {
  const runtime=useMemo<CheckoutRuntime>(()=>{
    const scope={businessId,sessionOwnerId};
    const root=`/businesses/${businessId}`;
    const canWrite=pilot||allowSyntheticWrite;
    const save=pilot?saveOriginalDepotPilotSale:saveOriginalCheckoutRehearsal;
    const recover=pilot?recoverOriginalDepotPilotSale:recoverOriginalCheckoutRehearsal;
    const noWrite=async()=>{throw new Error("This rehearsal cannot record or recover a sale.");};
    return {
      kind:"depot",
      readOnly:!canWrite,
      exactPricing:canWrite&&Boolean(exactPriceVersion),
      exactPriceVersion: exactPriceVersion ?? undefined,
      looseRetailPriceEnabled:pilot&&looseRetailPriceEnabled,
      initialDepositRates:depositRates,
      optionalDepositEnabled:pilot&&optionalDepositEnabled,
      depositAgreementEnabled:pilot&&depositAgreementEnabled,
      splitOwedEmptiesEnabled:pilot&&splitOwedEmptiesEnabled,
      extraEmptiesEnabled:pilot&&extraEmptiesEnabled,
      previewOlderEmpties:pilot&&extraEmptiesEnabled
        ? (customerId,crateIds,bottleTypes)=>previewCheckoutOlderEmpties(scope,customerId,crateIds,bottleTypes)
        : undefined,
      issuedCrates:pilot?issuedCrates:undefined,
      bareCrates:pilot?bareCrates:undefined,
      ordinaryBareCratesEnabled:pilot&&ordinaryBareCratesEnabled,
      combinedCarryDepositEnabled:pilot&&combinedCarryDepositEnabled,
      mixedPreviousBalanceEnabled:pilot&&mixedPreviousBalanceEnabled,
      rememberBlockedRetailPrice:pilot ? (productId)=>rememberBlockedRetailPrice(businessId,productId,sessionOwnerId) : undefined,
      refreshDepositPrices: async () => (await requestSharedDepotReview(scope,null)).depositRates,
      refreshSaleCatalog:async()=>({catalog:(await requestSharedDepotReview(scope,null)).catalog}),
      readBalance:async(customerId,signal)=>{
        if (customerId === WALK_IN) return Response.json({amount:0});
        return requestSharedDepotBalance(scope,customerId,signal);
      },
      requestSaleReview:async(customerId,signal)=>{
        if (customerId === WALK_IN) {
          const snapshot = await requestSharedDepotReview(scope,null,signal);
          return snapshot.catalog.customers.some(c=>c.id===WALK_IN)
            ? {catalog:snapshot.catalog,amount:0,depositRates:snapshot.depositRates}
            : {error:"Walk-in checkout isn’t available for this depot.",code:"access_denied"};
        }
        const snapshot=await requestSharedDepotReview(scope,customerId,signal);
        if(!snapshot.previousBalance)
          return {error:"Could not check the recorded previous balance.",code:"debt_unavailable"};
        return {catalog:snapshot.catalog,amount:snapshot.previousBalance.state==="recorded"?snapshot.previousBalance.amount:0,depositRates:snapshot.depositRates};
      },
      saveSale:canWrite ? (requestId,draft,confirmed)=>pilot&&draft.extraEmpties&&draft.extraEmpties.length>0
        ? saveExtraEmptiesDepotSale(scope,requestId,draft,confirmed)
        : pilot&&draft.bareCrates===undefined&&draft.issuedCrate!==undefined
        ? saveIssuedCrateSale(scope,requestId,draft)
        : save(scope,requestId,draft,confirmed) : noWrite,
      recoverSale:canWrite ? (requestId,draft)=>pilot&&draft.extraEmpties&&draft.extraEmpties.length>0
        ? recoverExtraEmptiesDepotSale(scope,requestId,draft)
        : pilot&&draft.bareCrates!==undefined
        ? recoverBareCrateDepotSale(scope,requestId,draft)
        : pilot&&draft.issuedCrate!==undefined
        ? recoverIssuedCrateSale(scope,requestId,draft)
        : recover(scope,requestId,draft.optionalDepositKey!==undefined,draft.depositAgreement,expectedMixedPreviousBalancePayment(draft)??undefined,expectedLooseRetailItems(draft.lines)) : noWrite,
      closeMissingSale:pilot ? async (requestId,draft)=>draft.extraEmpties&&draft.extraEmpties.length>0
        ? recoverExtraEmptiesDepotSale(scope,requestId,draft)
        : draft.bareCrates!==undefined
        ? closeMissingBareCrateDepotSale(scope,requestId,draft)
        : draft.issuedCrate!==undefined
        ? closeMissingIssuedCrateSale(scope,requestId,draft)
        : closeMissingOriginalDepotPilotSale(scope,requestId,draft.optionalDepositKey!==undefined,draft.depositAgreement,expectedMixedPreviousBalancePayment(draft)??undefined,expectedLooseRetailItems(draft.lines)) : undefined,
      splitEnabled:canWrite,
      multiEnabled:canWrite,
      links:{
        signIn:`/sign-in?next=${encodeURIComponent(root+"/sales")}`,
        receipt:id=>`${root}/sales/${id}/receipt`,
        customer:id=>`${root}/customers/${id}/pay`,
        product:()=>`${root}/drinks`,
        sellingPrices: (product, unit) => `${root}/prices/manage?${new URLSearchParams({ product, unit })}`,
        customers:`${root}/customers`,
      },
    };
  },[businessId,sessionOwnerId,depositRates,allowSyntheticWrite,pilot,exactPriceVersion,optionalDepositEnabled,depositAgreementEnabled,splitOwedEmptiesEnabled,extraEmptiesEnabled,issuedCrates,bareCrates,ordinaryBareCratesEnabled,combinedCarryDepositEnabled,mixedPreviousBalanceEnabled,looseRetailPriceEnabled]);
  return <section aria-label={pilot?"Original depot checkout":"Original checkout rehearsal"}>
    {pilot ? <>
      <nav aria-label="Depot shortcuts" className="mb-2 hidden flex-wrap gap-x-2 gap-y-1 sm:flex">
        {[["", "Depot Home"], ["/customers", "Customers"], ["/records?range=today", "Records"], ["/stock", "Stock"]].map(([suffix, label]) =>
          <Link key={label} href={`/businesses/${businessId}${suffix}`} className="depot-flow-control">{label}</Link>)}
      </nav>
      <p className="mb-3 hidden text-sm font-semibold sm:block">{businessName} · Sales</p>
    </> :
      <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold">Test only: {businessName}. {allowSyntheticWrite?"Synthetic sales only.":"Sales cannot be recorded here."}</p>}
    <CheckoutScreen scope={{kind:"depot",businessId,ownerId:sessionOwnerId}} runtime={runtime} initialCatalog={catalog} initiallyShowPaused={initiallyShowPaused}/>
  </section>;
}

/** Same test route after a pause. Check only the pending original-screen
 * reference; the paused surface has neither a catalogue nor a sale action. */
export function PausedOriginalCheckoutRehearsal({businessId,sessionOwnerId,pilot=false}:{businessId:string;sessionOwnerId:string;pilot?:boolean}) {
  const sales=useSaleDrafts({kind:"depot",businessId,ownerId:sessionOwnerId});
  const [busy,start]=useTransition();
  const [message,setMessage]=useState("");
  const [receiptId,setReceiptId]=useState<string|null>(null);
  const resumeId=sales.state.active?.saveUncertain===true?sales.state.active.id:null;

  return <section aria-label="Paused original checkout" className="mx-auto max-w-xl space-y-3 rounded-xl border p-4">
    <h1 className="text-xl font-bold">Original checkout paused</h1>
    <p>No new sale can be recorded.</p>
    {receiptId ? <>
      <p role="status">Sale already recorded. No second sale was recorded.</p>
      <Link className="primary inline-flex min-h-11 items-center" href={`/businesses/${businessId}/sales/${receiptId}/receipt`}>View original receipt</Link>
    </> : resumeId && isUuid(resumeId) &&
      <button type="button" className="secondary min-h-11" disabled={busy} onClick={()=>start(async()=>{
        setMessage("");
        try {
          const recover=pilot?recoverOriginalDepotPilotSale:recoverOriginalCheckoutRehearsal;
          const draft=sales.state.active?.draft;
          const result=pilot&&draft&&draft.extraEmpties&&draft.extraEmpties.length>0
            ? await recoverExtraEmptiesDepotSale({businessId,sessionOwnerId},resumeId,draft)
            : pilot&&draft&&draft.bareCrates!==undefined
            ? await recoverBareCrateDepotSale({businessId,sessionOwnerId},resumeId,draft)
            : pilot&&draft&&draft.issuedCrate!==undefined
            ? await recoverIssuedCrateSale({businessId,sessionOwnerId},resumeId,draft)
            : await recover({businessId,sessionOwnerId},resumeId,draft?.optionalDepositKey!==undefined,draft?.depositAgreement,draft?expectedMixedPreviousBalancePayment(draft)??undefined:undefined,draft?expectedLooseRetailItems(draft.lines):undefined);
          if("recovered" in result && result.recovered) {
            setReceiptId(result.recovered.saleId);
            // Keep the original reference after failed cleanup rather than replacing it.
            if(!await sales.complete(resumeId)) setMessage("The receipt was found, but this device could not clear the draft.");
          } else setMessage(result.error);
        } catch { setMessage("Could not check the sale yet. Do not record it again."); }
      })}>{busy?"Checking…":"Check Sale"}</button>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
