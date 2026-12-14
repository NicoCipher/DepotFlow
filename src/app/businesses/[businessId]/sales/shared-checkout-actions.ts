"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesPackingReceipt, readPackingDepositQuote, readPackingSaleDraft } from "@/domain/packing-sale-draft";
import { EXACT_CHECKOUT_PRICE_VERSION, LEGACY_BASKET_PRICE_VERSION } from "@/domain/exact-checkout-review";
import { prepareDisposablePackingSale, prepareRegisteredPackingSale, prepareSharedDepotSale, sharedDepotReceiptPath, type ConfirmedDepotPayment } from "@/domain/shared-depot-checkout";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { sharedCheckoutRecovery } from "@/domain/shared-depot-recovery";
import type { SaleDraft } from "@/domain/sale-builder";
import { checkBusinessSale, saveBusinessSale, saveDisposableBusinessPackingSale, saveRegisteredBusinessPackingSale } from "./actions";
import { createClient } from "@/lib/supabase/server";
import { readDepotCheckoutPriceVersion, readDepotOriginalPilotAccess } from "@/lib/businesses/sales-availability";
import { isUuid } from "@/domain/ids";
import { isConfiguredPackingAccountDepot, isConfiguredPackingSalesDepot } from "@/domain/packing-account-access";
import { registeredPackingRecovery } from "@/domain/registered-packing-recovery";

type SharedScope = {businessId:string;sessionOwnerId:string};

/** Uses the existing authorized, idempotent depot writer. No legacy RPC. */
export async function saveSharedDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  return submitSharedDepotSale(scope,requestId,draft,confirmed,false);
}
async function submitSharedDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment,exactPricing:boolean) {
  let input: ReturnType<typeof prepareSharedDepotSale>;
  try { input=prepareSharedDepotSale(scope,requestId,draft,{...confirmed,exactPriceVersion:confirmed?.exactPriceVersion ?? LEGACY_BASKET_PRICE_VERSION},exactPricing); }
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

/** Implements the original checkout screen’s recovery contract.
 * No unavailable read or missing receipt can unlock a pending draft. */
export async function recoverSharedDepotSaleForOriginal(scope:SharedScope,requestId:string) {
  try { return sharedCheckoutRecovery(await recoverSharedDepotSale(scope,requestId)); }
  catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
}

function canWriteRehearsal(businessId:unknown) {
  return canWriteOriginalCheckoutRehearsal(process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.GITHUB_ACTIONS,process.env.DEPOTFLOW_ORIGINAL_CHECKOUT_E2E_WRITE,businessId);
}

export async function saveOriginalCheckoutRehearsal(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  if(!canWriteRehearsal(scope?.businessId)) throw new Error("This checkout rehearsal cannot record sales outside the disposable test.");
  return runOriginalSale(scope,requestId,draft,confirmed,process.env.DEPOTFLOW_EXACT_CHECKOUT_E2E==="true"&&confirmed?.exactPricing===true);
}

async function runOriginalSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment,exactPricing=false) {
  const result=await submitSharedDepotSale(scope,requestId,draft,confirmed,exactPricing);
  if(result.kind==="saved") return {recovered:{saleId:result.sale.id,newlySaved:true}} as const;
  // Only the existing writer's database-fenced refusal may release the
  // request. A local validation error does not prove a prior delivery lost.
  if(result.kind==="rejected") return {error:result.message,code:"sale_not_saved"} as const;
  return {error:result.message,code:"save_uncertain"} as const;
}

export async function recoverOriginalCheckoutRehearsal(scope:SharedScope,requestId:string) {
  if(!canWriteRehearsal(scope?.businessId)) throw new Error("This checkout rehearsal cannot check sales outside the disposable test.");
  return recoverSharedDepotSaleForOriginal(scope,requestId);
}

async function originalPilotAccess(scope:SharedScope) {
  if(!isUuid(scope?.businessId)||!isUuid(scope?.sessionOwnerId)) return "unavailable";
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if(error||user?.id!==scope.sessionOwnerId) return "unavailable";
  return readDepotOriginalPilotAccess(supabase,scope.businessId);
}

export async function saveOriginalDepotPilotSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  if(await originalPilotAccess(scope)!=="ready")
    return {error:"New sales are paused. If you already submitted this sale, check it before trying again.",code:"save_uncertain"} as const;
  // Keep the browser's reviewed price version; never silently reprice on save.
  return runOriginalSale(scope,requestId,draft,confirmed,confirmed?.exactPricing===true);
}

/** User-confirmed close of an unsaved request. The database checks for an
 * existing receipt under the writer lock before recording the fence. */
export async function closeMissingOriginalDepotPilotSale(scope:SharedScope,requestId:string) {
  try {
    const access=await originalPilotAccess(scope);
    if(access!=="ready"&&access!=="paused") return sharedCheckoutRecovery({kind:"unavailable"});
    return sharedCheckoutRecovery(await checkBusinessSale({...scope,requestId,close:true}));
  } catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
}
export async function recoverOriginalDepotPilotSale(scope:SharedScope,requestId:string) {
  const access=await originalPilotAccess(scope);
  if(access!=="ready"&&access!=="paused")
    return sharedCheckoutRecovery({kind:"unavailable"});
  return recoverSharedDepotSaleForOriginal(scope,requestId);
}

/** A selected carry crate never falls through to the ordinary writer. */
export async function saveOriginalPackingRehearsal(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  if (!canWriteRehearsal(scope?.businessId)) return sharedCheckoutRecovery({kind:"unavailable"});
  let payload:ReturnType<typeof prepareDisposablePackingSale>;
  try { payload=prepareDisposablePackingSale(scope,requestId,draft,confirmed); }
  catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
  const result=await saveDisposableBusinessPackingSale(payload.input,payload.selection,payload.packingDeposit);
  if (result.kind==="saved") return {recovered:{saleId:result.sale.id,newlySaved:true}} as const;
  if (result.kind==="rejected") return {error:result.message,code:"sale_not_saved"} as const;
  return {error:result.message,code:"save_uncertain"} as const;
}

export async function recoverOriginalPackingRehearsal(scope:SharedScope,requestId:string,draft:SaleDraft) {
  if (!canWriteRehearsal(scope?.businessId)||!isUuid(requestId)||!isUuid(scope?.sessionOwnerId))
    return sharedCheckoutRecovery({kind:"unavailable"});
  const packing=readPackingSaleDraft(draft.packing,draft.customerId);
  if (!packing||packing==="needs_review") return sharedCheckoutRecovery({kind:"unavailable"});
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if (error||user?.id!==scope.sessionOwnerId) return sharedCheckoutRecovery({kind:"unavailable"});
  const result=await (supabase as SupabaseClient).rpc("owner_check_packing_checkout",{p_business:scope.businessId,p_request:requestId});
  const receipt=result.data;
  if (result.error||!receipt||typeof receipt!=="object"||Array.isArray(receipt))
    return sharedCheckoutRecovery({kind:"unavailable"});
  if (receipt.status==="saved"&&typeof receipt.saleId==="string"&&matchesPackingReceipt(receipt.packing,packing.selected,receipt.packingDeposit,packing.deposit))
    return sharedCheckoutRecovery({kind:"saved",saleId:receipt.saleId});
  if (receipt.status==="closed") return sharedCheckoutRecovery({kind:"closed"});
  return sharedCheckoutRecovery({kind:"unavailable"});
}

export async function reviewOriginalPackingRehearsal(scope:SharedScope,draft:SaleDraft) {
  if (!canWriteRehearsal(scope?.businessId)||!isUuid(scope?.sessionOwnerId)) return null;
  const packing=readPackingSaleDraft(draft.packing,draft.customerId);
  if (!packing||packing==="needs_review") return null;
  const supabase=await createClient();
  const {data:{user},error}=await supabase.auth.getUser();
  if (error||user?.id!==scope.sessionOwnerId) return null;
  const result=await (supabase as SupabaseClient).rpc("owner_review_packing_checkout",{
    p_business:scope.businessId,p_customer:packing.customerId,p_selection:packing.selected,
  });
  return result.error?null:readPackingDepositQuote(result.data,packing.customerId,packing.selected);
}

async function resolveRegisteredPackingCheckout(scope:SharedScope,requestId:string,draft:SaleDraft,close:boolean) {
  const unavailable=()=>sharedCheckoutRecovery({kind:"unavailable"});
  if (!isUuid(requestId)||!isUuid(scope?.sessionOwnerId)||
    !isConfiguredPackingAccountDepot(scope?.businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT))
    return unavailable();
  const packing=readPackingSaleDraft(draft?.packing,draft?.customerId);
  if (!packing||packing==="needs_review") return unavailable();
  try {
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if (error||user?.id!==scope.sessionOwnerId) return unavailable();
    // No issuance flag here: signed recovery must survive a pause.
    const result=await (supabase as SupabaseClient).rpc("owner_resolve_registered_packing_checkout",{
      p_business:scope.businessId,p_request:requestId,p_customer:packing.customerId,
      p_selection:packing.selected,p_close:close,
    });
    if (result.error) return unavailable();
    // Recover the recorded tender legs against the existing locked review,
    // never a new quote or a different method that happens to total the same.
    const expectedTenders=result.data?.status!=="saved" || draft.paymentMode==="single" ? undefined : prepareRegisteredPackingSale(
      scope,requestId,draft,{exactPricing:true,deposit:packing.ordinaryDeposit},
    ).input.tenders;
    return registeredPackingRecovery(result.data,packing,close,expectedTenders);
  } catch { return unavailable(); }
}

export async function recoverRegisteredPackingCheckout(scope:SharedScope,requestId:string,draft:SaleDraft) {
  return resolveRegisteredPackingCheckout(scope,requestId,draft,false);
}

export async function closeRegisteredPackingCheckout(scope:SharedScope,requestId:string,draft:SaleDraft) {
  return resolveRegisteredPackingCheckout(scope,requestId,draft,true);
}


export async function saveRegisteredPackingCheckout(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  if (!isConfiguredPackingSalesDepot(scope?.businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT,process.env.DEPOTFLOW_PACKING_SALES_DEPOT))
    return sharedCheckoutRecovery({kind:"unavailable"});
  try {
    const payload=prepareRegisteredPackingSale(scope,requestId,draft,confirmed);
    const result=await saveRegisteredBusinessPackingSale(payload.input,payload.selection,payload.packingDeposit,payload.ordinaryDeposit);
    if (result.kind==="saved") return {recovered:{saleId:result.sale.id,newlySaved:true}} as const;
    return {error:result.message,code:"save_uncertain"} as const;
  } catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
}

export async function reviewRegisteredPackingCheckout(scope:SharedScope,draft:SaleDraft) {
  if (!isUuid(scope?.sessionOwnerId) ||
    !isConfiguredPackingSalesDepot(scope?.businessId,process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT,process.env.DEPOTFLOW_PACKING_SALES_DEPOT))
    return null;
  const packing=readPackingSaleDraft(draft?.packing,draft?.customerId);
  if (!packing||packing==="needs_review") return null;
  try {
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if (error||user?.id!==scope.sessionOwnerId||
      await readDepotOriginalPilotAccess(supabase,scope.businessId)!=="ready"||
      await readDepotCheckoutPriceVersion(supabase,scope.businessId)!==EXACT_CHECKOUT_PRICE_VERSION) return null;
    const result=await (supabase as SupabaseClient).rpc("owner_review_packing_checkout",{
      p_business:scope.businessId,p_customer:packing.customerId,p_selection:packing.selected,
    });
    return result.error?null:readPackingDepositQuote(result.data,packing.customerId,packing.selected);
  } catch { return null; }
}
