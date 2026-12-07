"use client";
import Link from "next/link";
import { useMemo,useState,useTransition } from "react";
import { useSaleDrafts } from "@/components/sale-draft-session";
import { isUuid } from "@/domain/ids";
import { CheckoutScreen } from "@/components/sale-builder";
import type {CompleteReturnChoice} from "@/components/complete-return-control";
import type { CheckoutRuntime } from "@/components/checkout-runtime";
import { requestSharedDepotReview } from "@/domain/shared-depot-review";
import type { SaleCatalog } from "@/domain/sale-builder";
import type { CheckoutDepositRates } from "@/domain/checkout-deposit";
import { saveOriginalCheckoutRehearsal,recoverOriginalCheckoutRehearsal } from "./shared-checkout-actions";

export function OriginalCheckoutRehearsal({businessId,sessionOwnerId,businessName,catalog,depositRates,allowSyntheticWrite,completeReturnChoices}:{
  completeReturnChoices?:CompleteReturnChoice[];
  businessId:string;sessionOwnerId:string;businessName:string;catalog:SaleCatalog;depositRates:CheckoutDepositRates|null;allowSyntheticWrite:boolean;
}) {
  const runtime=useMemo<CheckoutRuntime>(()=>{
    const scope={businessId,sessionOwnerId};
    const root=`/businesses/${businessId}`;
    const noWrite=async()=>{throw new Error("This rehearsal cannot record or recover a sale.");};
    return {
      kind:"depot",
      readOnly:!allowSyntheticWrite,
      completeReturnChoices,
      initialDepositRates:depositRates,
      refreshSaleCatalog:async()=>({catalog:(await requestSharedDepotReview(scope,null)).catalog}),
      readBalance:async(customerId,signal)=>{
        const snapshot=await requestSharedDepotReview(scope,customerId,signal);
        if(snapshot.previousBalance?.state!=="recorded")
          return Response.json({error:"No verified previous balance is available."},{status:503});
        return Response.json({amount:snapshot.previousBalance.amount});
      },
      requestSaleReview:async(customerId,signal)=>{
        const snapshot=await requestSharedDepotReview(scope,customerId,signal);
        if(snapshot.previousBalance?.state!=="recorded")
          return {error:"No verified previous balance is available.",code:"debt_unavailable"};
        return {catalog:snapshot.catalog,amount:snapshot.previousBalance.amount,depositRates:snapshot.depositRates};
      },
      saveSale:allowSyntheticWrite ? (requestId,draft,confirmed)=>saveOriginalCheckoutRehearsal(scope,requestId,draft,confirmed) : noWrite,
      recoverSale:allowSyntheticWrite ? requestId=>recoverOriginalCheckoutRehearsal(scope,requestId) : noWrite,
      splitEnabled:allowSyntheticWrite,
      multiEnabled:allowSyntheticWrite,
      links:{
        signIn:`/sign-in?next=${encodeURIComponent(root+"/sales")}`,
        receipt:id=>`${root}/sales/${id}/receipt`,
        customer:id=>`${root}/customers/${id}`,
        product:()=>`${root}/drinks`,
        customers:`${root}/customers`,
      },
    };
  },[businessId,sessionOwnerId,depositRates,allowSyntheticWrite,completeReturnChoices]);
  return <section aria-label="Original checkout rehearsal">
    <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold">Test only: {businessName}. {allowSyntheticWrite?"Synthetic sales only.":"Sales cannot be recorded here."}</p>
    <CheckoutScreen scope={{kind:"depot",businessId,ownerId:sessionOwnerId}} runtime={runtime} initialCatalog={catalog}/>
  </section>;
}

/** Same test route after a pause. Check only the pending original-screen
 * reference; the paused surface has neither a catalogue nor a sale action. */
export function PausedOriginalCheckoutRehearsal({businessId,sessionOwnerId}:{businessId:string;sessionOwnerId:string}) {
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
          const result=await recoverOriginalCheckoutRehearsal({businessId,sessionOwnerId},resumeId);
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
