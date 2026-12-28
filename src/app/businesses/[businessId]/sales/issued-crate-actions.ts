"use server";

import { readIssuedCrateSaleRecovery } from "@/domain/depot-issued-crate-recovery";
import { isUuid } from "@/domain/ids";
import { prepareIssuedCrateExactSale, prepareIssuedCrateRehearsalSale, reviewedIssuedCrateDraft } from "@/domain/shared-depot-checkout";
import type { SaleDraft } from "@/domain/sale-builder";
import { issuedCheckoutMissingStatus } from "@/domain/depot-checkout-failure";
import { checkBusinessSale, saveBusinessSale } from "./actions";
import { createClient } from "@/lib/supabase/server";

/** The signed owner route does not use the raw rehearsal RPCs. There is no
 * ordinary-save fallback for an attempted crate and unpaid-change sale. */
export async function saveIssuedCrateSale(
  scope:{businessId:string;sessionOwnerId:string},requestId:string,draft:SaleDraft,
) {
  try {
    const pinned=draft?.issuedCrate?.exactPriceVersion;
    const input=pinned ? prepareIssuedCrateExactSale(scope,requestId,draft,pinned)
      : prepareIssuedCrateRehearsalSale(scope,requestId,draft);
    const result=await saveBusinessSale(input);
    if (result.kind==="saved") return {recovered:{saleId:result.sale.id,newlySaved:true}} as const;
    return {error:result.message,code:result.kind==="rejected"?"sale_not_saved":"save_uncertain"} as const;
  } catch {
    return {error:"Check the original sale before trying it again.",code:"save_uncertain"} as const;
  }
}

export async function recoverIssuedCrateSale(
  scope:{businessId:string;sessionOwnerId:string},requestId:string,draft:SaleDraft,
) {
  const uncertain={error:"The original crate and change receipt could not be confirmed.",code:"save_uncertain"} as const;
  if(!scope || !draft || !isUuid(scope.businessId) || !isUuid(scope.sessionOwnerId) || !isUuid(requestId)) return uncertain;
  try {
    const reviewed=reviewedIssuedCrateDraft(draft);
    if(!reviewed) return uncertain;
    const supabase=await createClient();
    const {data:{user},error:authError}=await supabase.auth.getUser();
    if(authError||user?.id!==scope.sessionOwnerId) return uncertain;
    const {data,error}=await supabase.rpc("owner_read_issued_crate_checkout_receipt",{
      p_business_id:scope.businessId,p_request_id:requestId,
    });
    if(error) return uncertain;
    const missing=issuedCheckoutMissingStatus(data);
    if(missing==="closed") return {error:"This sale wasn’t saved. Your draft is still here. Review it before trying again.",code:"sale_not_saved"} as const;
    if(missing==="unknown") return {
      error:"No receipt was found yet. You can close this attempt safely without discarding your draft.",
      code:"save_uncertain",canCloseMissingRequest:true,
    } as const;
    const exact=readIssuedCrateSaleRecovery(data,{
      ...reviewed.crate,amount:reviewed.change.changeOwed,
      receivedCash:Number(reviewed.crate.cashReceived),receivedTransfer:Number(reviewed.crate.transferReceived),
    });
    return exact ? {recovered:{saleId:exact.saleId,confirmedCrateAndChange:{
      changeOwed:exact.unpaidCashChange.amount,pocketCount:exact.extraEmptyCrate.pocketCount,
    }}} as const : uncertain;
  } catch { return uncertain; }
}

/** Called only after the owner confirms closing a missing attempt. If a save
 * wins the race, require the original, exact crate and change receipt. */
export async function closeMissingIssuedCrateSale(
  scope:{businessId:string;sessionOwnerId:string},requestId:string,draft:SaleDraft,
) {
  const before=await recoverIssuedCrateSale(scope,requestId,draft);
  if (!("canCloseMissingRequest" in before) || before.canCloseMissingRequest!==true) return before;
  try {
    const status=await checkBusinessSale({...scope,requestId,close:true});
    if(status.kind==="closed") return {error:"This sale wasn’t saved. Review your draft before trying again.",code:"sale_not_saved"} as const;
    if(status.kind==="saved") return recoverIssuedCrateSale(scope,requestId,draft);
  } catch { /* Remain locked on network, auth, or an incomplete response. */ }
  return {error:"The original attempt could not be closed. Keep this draft and check again.",code:"save_uncertain"} as const;
}
