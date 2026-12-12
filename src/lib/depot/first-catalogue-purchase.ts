"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isSealedPurchaseKind, purchaseOnlyNbPoolIdentity, type SealedPurchaseKind } from "@/domain/purchase-catalogue";
import { isUuid } from "@/domain/ids";
import { readDeliveryReceipt, type DeliveryReceipt } from "@/domain/stock-deliveries";

export type FirstCataloguePurchase = {
  depotId: string; ownerId: string; catalogueId: string;
  requestId: string; receivedOn: string; crates: number; cost: number; expectedUnits: number; fullEmptiesOut: number; expectedNbReturns?: number; packKind?: SealedPurchaseKind;
};

export async function saveFirstCataloguePurchase(input: FirstCataloguePurchase): Promise<
  { state: "saved"; receipt: DeliveryReceipt } | { state: "unknown" | "rejected"; message: string }
> {
  const isNb=input.expectedNbReturns!==undefined;
  if(isNb && (!purchaseOnlyNbPoolIdentity(input.catalogueId,input.expectedUnits) ||
    !Number.isSafeInteger(input.expectedNbReturns) || input.crates>(input.expectedNbReturns??0) ||
    input.fullEmptiesOut!==input.crates)) {
    return {state:"rejected",message:"Check the NB empties and crates received."};
  }
  if ((input.packKind !== undefined && (!isSealedPurchaseKind(input.packKind) || isNb)) ||
      ![input.depotId,input.ownerId,input.catalogueId,input.requestId].every(isUuid) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn) ||
      !Number.isSafeInteger(input.expectedUnits) || input.expectedUnits < 1 || input.expectedUnits > 120 ||
      !Number.isSafeInteger(input.crates) || input.crates<1 || input.crates>100000 ||
      !Number.isSafeInteger(input.cost) || input.cost<1 || input.cost>999999999 || (!isNb&&input.fullEmptiesOut!==0)) {
    return {state:"rejected",message:"Check your purchase date, quantities and cost."};
  }
  const db=await createClient();
  const {data:{user},error:authError}=await db.auth.getUser();
  if(authError||!user||user.id!==input.ownerId) return {state:"unknown",message:"Sign in to the same depot account to check this purchase."};
  const rpc=db.rpc.bind(db) as unknown as (
    name:"record_first_catalogue_purchase"|"record_first_medium_nb_pool_purchase",
    args:{p_business_id:string;p_request_id:string;p_catalogue_id:string;p_received_on:string;
      p_full_crates:number;p_cost_per_crate:number;p_expected_units:number;p_full_empties_out:number;p_expected_nb_returns?:number},
  )=>Promise<{data:unknown;error:null|{code:string}}>;
  const result=await rpc(isNb?"record_first_medium_nb_pool_purchase":"record_first_catalogue_purchase",{p_business_id:input.depotId,p_request_id:input.requestId,
    p_catalogue_id:input.catalogueId,p_received_on:input.receivedOn,p_full_crates:input.crates,
    p_cost_per_crate:input.cost,p_expected_units:input.expectedUnits,p_full_empties_out:input.fullEmptiesOut,...(isNb?{p_expected_nb_returns:input.expectedNbReturns}:{})});
  if(result.error) {
    // Keep the original request in place if a failure could follow a prior save.
    if(["22007","22008"].includes(result.error.code)) return {state:"rejected",message:"Choose a valid purchase date."};
    return {state:"unknown",message:"Couldn’t confirm the purchase. Check this same purchase or look in Purchase history before trying again."};
  }
  const receipt=readDeliveryReceipt(result.data);
  if(!receipt||receipt.id!==input.requestId||receipt.receivedOn!==input.receivedOn||receipt.lines.length!==1||
      receipt.lines[0].crates!==input.crates||receipt.lines[0].costPerCrate!==input.cost||
      receipt.lines[0].bottlesPerCrate!==input.expectedUnits||
      (input.packKind ? receipt.lines[0].packKind!==input.packKind || receipt.lines[0].returnable!==false
        : receipt.lines[0].packKind!==undefined || receipt.lines[0].fullCratesOut!==input.fullEmptiesOut)||
      (isNb&&(receipt.lines[0].brewery!=="NB"||receipt.lines[0].breweryReturnsOut!==input.fullEmptiesOut))) {
    return {state:"unknown",message:"Couldn’t verify the receipt. Check the same purchase rather than making another."};
  }
  const prefix=`/businesses/${input.depotId}`;
  for(const path of [prefix,`${prefix}/stock`,`${prefix}/stock/receive`,`${prefix}/records`]) revalidatePath(path);
  return {state:"saved",receipt};
}
