"use server";

import type { SaleDepositAgreement } from "@/domain/sale-deposit-quote";
import { LEGACY_BASKET_PRICE_VERSION } from "@/domain/exact-checkout-review";
import type { ExpectedMixedPreviousBalance } from "@/domain/mixed-previous-balance-payment";
import { expectedBareCrateReceipt, expectedMixedPreviousBalancePayment, prepareSharedDepotSale, sharedDepotReceiptPath, type ConfirmedDepotPayment } from "@/domain/shared-depot-checkout";
import { canWriteOriginalCheckoutRehearsal } from "@/domain/original-checkout-rehearsal";
import { sharedCheckoutRecovery } from "@/domain/shared-depot-recovery";
import type { SaleDraft } from "@/domain/sale-builder";
import { expectedLooseRetailItems, type ExpectedLooseRetailItems } from "@/domain/loose-retail-receipt";
import { checkoutPricingIssue } from "@/domain/sale-pricing-choice";
import { checkBusinessSale, saveBusinessSale } from "./actions";
import { createClient } from "@/lib/supabase/server";
import { readBareCrateCheckoutAvailability, readOrdinaryBareCrateCheckoutAvailability, readCombinedCarryDepositAvailability, readMixedPreviousBalanceAvailability, readDepotOriginalPilotAccess, readSplitOwedEmptiesAvailability } from "@/lib/businesses/sales-availability";
import { isUuid } from "@/domain/ids";
import { readBareCrateSaleRecovery } from "@/domain/depot-bare-crate-recovery";
import { readCarryDepositProof,readSavedDeposit } from "@/domain/checkout-deposit";
import { sameSaleDepositAgreement } from "@/domain/sale-deposit-quote";

type SharedScope = {businessId:string;sessionOwnerId:string};

/** Uses the existing authorized, idempotent depot writer. No legacy RPC. */
export async function saveSharedDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment) {
  return submitSharedDepotSale(scope,requestId,draft,confirmed,false);
}
async function submitSharedDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment,exactPricing:boolean,allowOneOff=false,allowSplitOwedEmpties=false,allowBareCrates=false,allowOrdinaryBareCrates=false,allowCombinedCarryDeposit=false,allowMixedPreviousBalance=false) {
  let input: ReturnType<typeof prepareSharedDepotSale>;
  try { input=prepareSharedDepotSale(scope,requestId,draft,{...confirmed,exactPriceVersion:confirmed?.exactPriceVersion ?? LEGACY_BASKET_PRICE_VERSION},exactPricing,allowOneOff,allowSplitOwedEmpties,allowBareCrates,allowOrdinaryBareCrates,allowCombinedCarryDeposit,allowMixedPreviousBalance); }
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
export async function recoverSharedDepotSale(scope:SharedScope,requestId:string,requireDeposit=false,expectedDepositAgreement?:SaleDepositAgreement|null,expectedMixedPrevious?:ExpectedMixedPreviousBalance,expectedLooseRetail?:ExpectedLooseRetailItems) {
  if(!scope) return {kind:"unavailable"} as const;
  const result=await checkBusinessSale({...scope,requestId,close:false,requireDeposit,expectedDepositAgreement,expectedMixedPrevious,expectedLooseRetail});
  if(result.kind!=="saved") return result;
  return {...result,receipt:sharedDepotReceiptPath(scope.businessId,result.saleId)};
}

/** Implements the original checkout screen’s recovery contract.
 * No unavailable read or missing receipt can unlock a pending draft. */
export async function recoverSharedDepotSaleForOriginal(scope:SharedScope,requestId:string,requireDeposit=false,expectedDepositAgreement?:SaleDepositAgreement|null,expectedMixedPrevious?:ExpectedMixedPreviousBalance,expectedLooseRetail?:ExpectedLooseRetailItems) {
  try { return sharedCheckoutRecovery(await recoverSharedDepotSale(scope,requestId,requireDeposit,expectedDepositAgreement,expectedMixedPrevious,expectedLooseRetail)); }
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

async function runOriginalSale(scope:SharedScope,requestId:string,draft:SaleDraft,confirmed:ConfirmedDepotPayment,exactPricing=false,allowOneOff=false,allowSplitOwedEmpties=false,allowBareCrates=false,allowOrdinaryBareCrates=false,allowCombinedCarryDeposit=false,allowMixedPreviousBalance=false) {
  const issue=checkoutPricingIssue(draft,exactPricing?"exact":"legacy");
  if(issue)return {error:issue,code:"pricing_required"} as const;
  const result=await submitSharedDepotSale(scope,requestId,draft,confirmed,exactPricing,allowOneOff,allowSplitOwedEmpties,allowBareCrates,allowOrdinaryBareCrates,allowCombinedCarryDeposit,allowMixedPreviousBalance);
  if(result.kind==="saved") return {recovered:{saleId:result.sale.id,newlySaved:true}} as const;
  // Only the existing writer's database-fenced refusal may release the
  // request. A local validation error does not prove a prior delivery lost.
  if(result.kind==="rejected") return {error:result.message,code:"sale_not_saved"} as const;
  return {error:result.message,code:"save_uncertain"} as const;
}

export async function recoverOriginalCheckoutRehearsal(scope:SharedScope,requestId:string,requireDeposit=false,expectedDepositAgreement?:SaleDepositAgreement|null,expectedMixedPrevious?:ExpectedMixedPreviousBalance,expectedLooseRetail?:ExpectedLooseRetailItems) {
  if(!canWriteRehearsal(scope?.businessId)) throw new Error("This checkout rehearsal cannot check sales outside the disposable test.");
  return recoverSharedDepotSaleForOriginal(scope,requestId,requireDeposit,expectedDepositAgreement,expectedMixedPrevious,expectedLooseRetail);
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
  const supabase=await createClient();
  const [splitOwedEmpties,bareCrates,ordinaryBareCrates,combinedCarryDeposit,mixedPreviousBalance]=await Promise.all([
    draft?.oweEmptiesKey && draft.paymentMode!=="single"
      ? readSplitOwedEmptiesAvailability(supabase,scope.businessId):false,
    draft?.bareCrates!==undefined ? readBareCrateCheckoutAvailability(supabase,scope.businessId):false,
    draft?.bareCrates!==undefined && draft.paymentMode==="single" ? readOrdinaryBareCrateCheckoutAvailability(supabase,scope.businessId):false,
    draft?.bareCrates!==undefined && confirmed?.deposit!==undefined ? readCombinedCarryDepositAvailability(supabase,scope.businessId):false,
    draft && expectedMixedPreviousBalancePayment(draft) ? readMixedPreviousBalanceAvailability(supabase,scope.businessId):false,
  ]);
  // The signed write action and the database independently check capability.
  return runOriginalSale(scope,requestId,draft,confirmed,confirmed?.exactPricing===true,true,splitOwedEmpties,bareCrates,ordinaryBareCrates,combinedCarryDeposit,mixedPreviousBalance);
}

/** User-confirmed close of an unsaved request. The database checks for an
 * existing receipt under the writer lock before recording the fence. */
export async function closeMissingOriginalDepotPilotSale(scope:SharedScope,requestId:string,requireDeposit=false,expectedDepositAgreement?:SaleDepositAgreement|null,expectedMixedPrevious?:ExpectedMixedPreviousBalance,expectedLooseRetail?:ExpectedLooseRetailItems) {
  try {
    const access=await originalPilotAccess(scope);
    if(access!=="ready"&&access!=="paused") return sharedCheckoutRecovery({kind:"unavailable"});
    return sharedCheckoutRecovery(await checkBusinessSale({...scope,requestId,close:true,requireDeposit,expectedDepositAgreement,expectedMixedPrevious,expectedLooseRetail}));
  } catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
}
export async function recoverOriginalDepotPilotSale(scope:SharedScope,requestId:string,requireDeposit=false,expectedDepositAgreement?:SaleDepositAgreement|null,expectedMixedPrevious?:ExpectedMixedPreviousBalance,expectedLooseRetail?:ExpectedLooseRetailItems) {
  const access=await originalPilotAccess(scope);
  if(access!=="ready"&&access!=="paused")
    return sharedCheckoutRecovery({kind:"unavailable"});
  return recoverSharedDepotSaleForOriginal(scope,requestId,requireDeposit,expectedDepositAgreement,expectedMixedPrevious,expectedLooseRetail);
}

async function proofForBareCrateSale(scope:SharedScope,requestId:string,draft:SaleDraft,saleId:string) {
  const expected=expectedBareCrateReceipt(draft);
  if(!expected||!isUuid(saleId)) return sharedCheckoutRecovery({kind:"unavailable"});
  const supabase=await createClient();
  const carryDeposit=readCarryDepositProof(draft.confirmedCarryDeposit);
  if (draft.confirmedCarryDeposit!==undefined && !carryDeposit)
    return sharedCheckoutRecovery({kind:"unavailable"});
  const args={p_business_id:scope.businessId,p_request_id:requestId};
  const {data,error}=carryDeposit
    ? await supabase.rpc("owner_check_checkout_ordinary_with_bare_crates_and_deposit",args)
    : await supabase.rpc("owner_check_checkout_split_with_bare_crates",args);
  if (carryDeposit) {
    if(error || !data || typeof data!=="object" || Array.isArray(data))
      return sharedCheckoutRecovery({kind:"unavailable"});
    const saved=readSavedDeposit(data.deposit);
    if(!saved || saved.amount!==carryDeposit.amount || saved.method!==carryDeposit.method
      || !sameSaleDepositAgreement(saved.agreement,carryDeposit.agreement)
      || data.depositRevision!==carryDeposit.revision || data.depositOptional!==(carryDeposit.intent==="one-off"))
      return sharedCheckoutRecovery({kind:"unavailable"});
  }
  const receipt=carryDeposit && data && typeof data==="object" && !Array.isArray(data)
    ? {status:data.status,saleId:data.saleId,extraEmptyCrates:data.extraEmptyCrates,tenders:data.tenders}:data;
  const proof=error?null:readBareCrateSaleRecovery(receipt,expected);
  return proof?.kind==="saved"&&proof.saleId===saleId.toLowerCase()
    ? sharedCheckoutRecovery({kind:"saved",saleId:proof.saleId})
    : sharedCheckoutRecovery({kind:"unavailable"});
}

async function checkBareCrates(scope:SharedScope,requestId:string,draft:SaleDraft,close:boolean) {
  const access=await originalPilotAccess(scope);
  if((access!=="ready"&&access!=="paused")||!isUuid(requestId)||!expectedBareCrateReceipt(draft))
    return sharedCheckoutRecovery({kind:"unavailable"});
  const carryDeposit=readCarryDepositProof(draft.confirmedCarryDeposit);
  if (draft.confirmedCarryDeposit!==undefined && !carryDeposit) return sharedCheckoutRecovery({kind:"unavailable"});
  const found=await checkBusinessSale({...scope,requestId,close,requireDeposit:!!carryDeposit,
    expectedDepositAgreement:carryDeposit?.agreement,expectedLooseRetail:expectedLooseRetailItems(draft.lines)});
  if(found.kind==="saved") return proofForBareCrateSale(scope,requestId,draft,found.saleId);
  return sharedCheckoutRecovery(found);
}

export async function recoverBareCrateDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft) {
  try { return await checkBareCrates(scope,requestId,draft,false); }
  catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
}
export async function closeMissingBareCrateDepotSale(scope:SharedScope,requestId:string,draft:SaleDraft) {
  try { return await checkBareCrates(scope,requestId,draft,true); }
  catch { return sharedCheckoutRecovery({kind:"unavailable"}); }
}
