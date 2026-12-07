"use server";

import { prepareSharedDepotSale, sharedDepotReceiptPath, type ConfirmedDepotPayment } from "@/domain/shared-depot-checkout";
import type { SaleDraft } from "@/domain/sale-builder";
import { checkBusinessSale, saveBusinessSale } from "./actions";

type SharedScope = {businessId:string;sessionOwnerId:string};

/** Uses the existing authorized, idempotent depot writer. No legacy RPC. */
export async function saveSharedDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  let input: ReturnType<typeof prepareSharedDepotSale>;
  try { input=prepareSharedDepotSale(scope,requestId,draft,confirmed); }
  catch(cause) {
    // This invocation did not submit a write. That does not prove a previous
    // invocation of the same reference failed; recover it if uncertain.
    return {kind:"not_submitted",message:cause instanceof Error?cause.message:"Review the sale again."} as const;
  }
  const result=await saveBusinessSale(input);
  if(result.kind!=="saved") return result;
  return {...result,receipt:sharedDepotReceiptPath(input.businessId,result.sale.id)};
}

/** An interrupted submission may already have committed. Look up its
 * existing reference without writing again or closing it implicitly. */
export async function recoverSharedDepotSale(scope:SharedScope,requestId:string) {
  if(!scope) return {kind:"unavailable"} as const;
  const result=await checkBusinessSale({...scope,requestId,close:false});
  if(result.kind!=="saved") return result;
  return {...result,receipt:sharedDepotReceiptPath(scope.businessId,result.saleId)};
}
