"use client";
import Link from "next/link";
import { useMemo,useState,useTransition } from "react";
import { useSaleDrafts } from "@/components/sale-draft-session";
import { WALK_IN } from "@/domain/walk-in-sale";
import { isUuid } from "@/domain/ids";
import { CheckoutScreen } from "@/components/sale-builder";
import type { ExactCheckoutPriceVersion } from "@/domain/exact-checkout-review";
import type { CheckoutRuntime } from "@/components/checkout-runtime";
import { requestSharedDepotBalance,requestSharedDepotReview } from "@/domain/shared-depot-review";
import type { SaleCatalog } from "@/domain/sale-builder";
import type { CheckoutDepositRates } from "@/domain/checkout-deposit";
import { saveOriginalCheckoutRehearsal,recoverOriginalCheckoutRehearsal,saveOriginalDepotPilotSale,recoverOriginalDepotPilotSale,closeMissingOriginalDepotPilotSale,saveOriginalPackingRehearsal,recoverOriginalPackingRehearsal,reviewOriginalPackingRehearsal,recoverRegisteredPackingCheckout,closeRegisteredPackingCheckout,saveRegisteredPackingCheckout,reviewRegisteredPackingCheckout } from "./shared-checkout-actions";

export function OriginalCheckoutRehearsal({businessId,sessionOwnerId,businessName,catalog,depositRates,allowSyntheticWrite,pilot=false,exactPriceVersion,initiallyShowPaused=false,packingPreviewOptions,packingRehearsal=false,registeredPackingRecovery=false,registeredPackingIssuance=false,registeredPackingCombinedDeposits=false}:{
  businessId:string;sessionOwnerId:string;businessName:string;catalog:SaleCatalog;depositRates:CheckoutDepositRates|null;allowSyntheticWrite:boolean;pilot?:boolean;exactPriceVersion?:ExactCheckoutPriceVersion|null;initiallyShowPaused?:boolean;packingPreviewOptions?:CheckoutRuntime["packingPreviewOptions"];packingRehearsal?:boolean;registeredPackingRecovery?:boolean;registeredPackingIssuance?:boolean;registeredPackingCombinedDeposits?:boolean;
}) {
  const runtime=useMemo<CheckoutRuntime>(()=>{
    const scope={businessId,sessionOwnerId};
    const root=`/businesses/${businessId}`;
    const canWrite=pilot||allowSyntheticWrite;
    const packingFixture=packingRehearsal && allowSyntheticWrite && !pilot;
    const packingWritable=Boolean(packingPreviewOptions?.length) && (packingFixture || (pilot && registeredPackingIssuance));
    const save=pilot?saveOriginalDepotPilotSale:saveOriginalCheckoutRehearsal;
    const recover=pilot?recoverOriginalDepotPilotSale:recoverOriginalCheckoutRehearsal;
    const noWrite=async()=>{throw new Error("This rehearsal cannot record or recover a sale.");};
    return {
      kind:"depot",
      packingPreviewOptions:packingWritable ? packingPreviewOptions : undefined,
      packingSaveAvailable:packingWritable,
      registeredPackingSplitAvailable:packingWritable && pilot && !packingFixture,
      packingCombinedDepositsAvailable:packingWritable && pilot && !packingFixture && registeredPackingCombinedDeposits,
      reviewPacking:packingWritable ? draft=>(packingFixture?reviewOriginalPackingRehearsal:reviewRegisteredPackingCheckout)(scope,draft) : undefined,
      readOnly:!canWrite,
      exactPricing:canWrite&&Boolean(exactPriceVersion),
      exactPriceVersion: exactPriceVersion ?? undefined,
      initialDepositRates:depositRates,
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
      saveSale:canWrite ? (requestId,draft,confirmed)=>draft.packing===undefined
        ? save(scope,requestId,draft,confirmed)
        : packingWritable ? (packingFixture?saveOriginalPackingRehearsal:saveRegisteredPackingCheckout)(scope,requestId,draft,confirmed) : noWrite()
        : noWrite,
      recoverSale:canWrite ? (requestId,draft)=>draft.packing===undefined
        ? recover(scope,requestId)
        : packingFixture ? recoverOriginalPackingRehearsal(scope,requestId,draft)
          : pilot && registeredPackingRecovery ? recoverRegisteredPackingCheckout(scope,requestId,draft) : noWrite()
        : noWrite,
      closeMissingSale:pilot ? (requestId,draft)=>draft.packing===undefined
        ? closeMissingOriginalDepotPilotSale(scope,requestId)
        : registeredPackingRecovery ? closeRegisteredPackingCheckout(scope,requestId,draft) : noWrite()
        : undefined,
      splitEnabled:canWrite,
      multiEnabled:canWrite,
      links:{
        signIn:`/sign-in?next=${encodeURIComponent(root+"/sales")}`,
        receipt:id=>`${root}/sales/${id}/receipt${packingFixture?"?packing=1":""}`,
        customer:id=>`${root}/customers/${id}`,
        product:()=>`${root}/drinks`,
        customers:`${root}/customers`,
      },
    };
  },[businessId,sessionOwnerId,depositRates,allowSyntheticWrite,pilot,exactPriceVersion,packingPreviewOptions,packingRehearsal,registeredPackingRecovery,registeredPackingIssuance,registeredPackingCombinedDeposits]);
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
export function PausedOriginalCheckoutRehearsal({businessId,sessionOwnerId,pilot=false,packingRehearsal=false,registeredPackingRecovery=false}:{
  businessId:string;sessionOwnerId:string;pilot?:boolean;packingRehearsal?:boolean;registeredPackingRecovery?:boolean;
}) {
  const sales=useSaleDrafts({kind:"depot",businessId,ownerId:sessionOwnerId});
  const [busy,start]=useTransition();
  const [message,setMessage]=useState("");
  const [receipt,setReceipt]=useState<{saleId:string;packing:boolean}|null>(null);
  const pending=sales.state.active?.saveUncertain===true?sales.state.active:null;
  const resumeId=pending?.id??null;

  return <section aria-label="Paused original checkout" className="mx-auto max-w-xl space-y-3 rounded-xl border p-4">
    <h1 className="text-xl font-bold">Original checkout paused</h1>
    <p>No new sale can be recorded.</p>
    {receipt ? <>
      <p role="status">Sale already recorded. No second sale was recorded.</p>
      <Link className="primary inline-flex min-h-11 items-center" href={`/businesses/${businessId}/sales/${receipt.saleId}/receipt${receipt.packing?"?packing=1":""}`}>View original receipt</Link>
    </> : pending && resumeId && isUuid(resumeId) &&
      <button type="button" className="secondary min-h-11" disabled={busy} onClick={()=>start(async()=>{
        setMessage("");
        try {
          const scope={businessId,sessionOwnerId};
          const isPacking=pending.draft.packing!==undefined;
          if(isPacking&&!packingRehearsal&&!(pilot&&registeredPackingRecovery)) {
            setMessage("Could not check this carry-crate sale yet. Keep its reference and don’t record it again.");
            return;
          }
          const result=isPacking
            ? await (packingRehearsal?recoverOriginalPackingRehearsal:recoverRegisteredPackingCheckout)(scope,resumeId,pending.draft)
            : await (pilot?recoverOriginalDepotPilotSale:recoverOriginalCheckoutRehearsal)(scope,resumeId);
          if("recovered" in result && result.recovered) {
            setReceipt({saleId:result.recovered.saleId,packing:isPacking&&packingRehearsal});
            // Keep the original reference after failed cleanup rather than replacing it.
            if(!await sales.complete(resumeId)) setMessage("The receipt was found, but this device could not clear the draft.");
          } else setMessage(result.error);
        } catch { setMessage("Could not check the sale yet. Do not record it again."); }
      })}>{busy?"Checking…":"Check Sale"}</button>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
