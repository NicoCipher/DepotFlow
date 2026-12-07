"use client";
import { useMemo } from "react";
import { CheckoutScreen } from "@/components/sale-builder";
import type { CheckoutRuntime } from "@/components/checkout-runtime";
import { requestSharedDepotReview } from "@/domain/shared-depot-review";
import type { SaleCatalog } from "@/domain/sale-builder";
import type { CheckoutDepositRates } from "@/domain/checkout-deposit";
import { saveOriginalCheckoutRehearsal,recoverOriginalCheckoutRehearsal } from "./shared-checkout-actions";

export function OriginalCheckoutRehearsal({businessId,sessionOwnerId,businessName,catalog,depositRates,allowSyntheticWrite}:{
  businessId:string;sessionOwnerId:string;businessName:string;catalog:SaleCatalog;depositRates:CheckoutDepositRates|null;allowSyntheticWrite:boolean;
}) {
  const runtime=useMemo<CheckoutRuntime>(()=>{
    const scope={businessId,sessionOwnerId};
    const root=`/businesses/${businessId}`;
    const noWrite=async()=>{throw new Error("This rehearsal cannot record or recover a sale.");};
    return {
      kind:"depot",
      readOnly:!allowSyntheticWrite,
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
  },[businessId,sessionOwnerId,depositRates,allowSyntheticWrite]);
  return <section aria-label="Original checkout rehearsal">
    <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold">Test only: {businessName}. {allowSyntheticWrite?"Synthetic sales only.":"Sales cannot be recorded here."}</p>
    <CheckoutScreen scope={{kind:"depot",businessId,ownerId:sessionOwnerId}} runtime={runtime} initialCatalog={catalog}/>
  </section>;
}
