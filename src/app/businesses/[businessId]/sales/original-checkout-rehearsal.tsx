"use client";
import Link from "next/link";
import { useMemo,useState,useTransition } from "react";
import { useSaleDrafts } from "@/components/sale-draft-session";
import { isUuid } from "@/domain/ids";
import { CheckoutScreen } from "@/components/sale-builder";
import type { CheckoutRuntime } from "@/components/checkout-runtime";
import { requestSharedDepotReview } from "@/domain/shared-depot-review";
import type { SaleCatalog } from "@/domain/sale-builder";
import { depositPriceAttention, type CheckoutDepositRates } from "@/domain/checkout-deposit";
import { CustomerIcon } from "@/components/customer-icon";
import { saveOriginalCheckoutRehearsal,recoverOriginalCheckoutRehearsal,saveOriginalDepotPilotSale,recoverOriginalDepotPilotSale } from "./shared-checkout-actions";

export function OriginalCheckoutRehearsal({businessId,sessionOwnerId,businessName,catalog,depositRates,allowSyntheticWrite,pilot=false}:{
  businessId:string;sessionOwnerId:string;businessName:string;catalog:SaleCatalog;depositRates:CheckoutDepositRates|null;allowSyntheticWrite:boolean;pilot?:boolean;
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
      initialDepositRates:depositRates,
      refreshSaleCatalog:async()=>({catalog:(await requestSharedDepotReview(scope,null)).catalog}),
      readBalance:async(customerId,signal)=>{
        const snapshot=await requestSharedDepotReview(scope,customerId,signal);
        if(!snapshot.previousBalance)
          return Response.json({error:"Could not check the recorded previous balance."},{status:503});
        // Zero means no amount is recorded for collection, not a verified opening entry.
        return Response.json({amount:snapshot.previousBalance.state==="recorded"?snapshot.previousBalance.amount:0});
      },
      requestSaleReview:async(customerId,signal)=>{
        const snapshot=await requestSharedDepotReview(scope,customerId,signal);
        if(!snapshot.previousBalance)
          return {error:"Could not check the recorded previous balance.",code:"debt_unavailable"};
        return {catalog:snapshot.catalog,amount:snapshot.previousBalance.state==="recorded"?snapshot.previousBalance.amount:0,depositRates:snapshot.depositRates};
      },
      saveSale:canWrite ? (requestId,draft,confirmed)=>save(scope,requestId,draft,confirmed) : noWrite,
      recoverSale:canWrite ? requestId=>recover(scope,requestId) : noWrite,
      splitEnabled:canWrite,
      multiEnabled:canWrite,
      links:{
        signIn:`/sign-in?next=${encodeURIComponent(root+"/sales")}`,
        receipt:id=>`${root}/sales/${id}/receipt`,
        customer:id=>`${root}/customers/${id}`,
        product:()=>`${root}/drinks`,
        customers:`${root}/customers`,
      },
    };
  },[businessId,sessionOwnerId,depositRates,allowSyntheticWrite,pilot]);
  const priceAttention=pilot?depositPriceAttention(catalog.products,depositRates):null;
  return <section aria-label={pilot?"Original depot checkout":"Original checkout rehearsal"}>
    {pilot ? <p className="mb-3 text-sm font-semibold">{businessName} · Sales</p> :
      <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold">Test only: {businessName}. {allowSyntheticWrite?"Synthetic sales only.":"Sales cannot be recorded here."}</p>}
    {priceAttention && <aside aria-label="Deposit prices need attention" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 sm:px-4">
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <CustomerIcon name="return" className="mt-0.5 size-5 shrink-0" />
        <div>
          <p className="text-sm font-bold">Deposit prices need attention</p>
          <p className="mt-0.5 text-xs leading-5 text-amber-900">{priceAttention==="missing"
            ?"Set prices for missing crates or bottles. Sales with all empties returned can continue."
            :"Couldn’t check deposit prices. Sales with all empties returned can continue."}</p>
        </div>
      </div>
      <Link href={`/businesses/${businessId}/deposit-prices?from=checkout`} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-amber-400 bg-white px-3 text-sm font-bold text-amber-950 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
        {priceAttention==="missing"?"Set deposit prices":"Check deposit prices"}
        <CustomerIcon name="chevron" className="size-4 rotate-180" />
      </Link>
    </aside>}
    <CheckoutScreen scope={{kind:"depot",businessId,ownerId:sessionOwnerId}} runtime={runtime} initialCatalog={catalog}/>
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
          const result=await recover({businessId,sessionOwnerId},resumeId);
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
