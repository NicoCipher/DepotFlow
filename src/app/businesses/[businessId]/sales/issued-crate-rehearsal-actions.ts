"use server";

import { canRehearseIssuedCrateSale, readIssuedCrateSaleRecovery } from "@/domain/depot-issued-crate-recovery";
import { isUuid } from "@/domain/ids";
import { prepareIssuedCrateRehearsalSale, sharedDepotReceiptPath } from "@/domain/shared-depot-checkout";
import type { SaleDraft } from "@/domain/sale-builder";
import { saveBusinessSale } from "./actions";
import { createClient } from "@/lib/supabase/server";

type Pending = {
  businessId: string;
  sessionOwnerId: string;
  requestId: string;
  reviewed: Parameters<typeof readIssuedCrateSaleRecovery>[1];
};

const unavailable = { kind: "unavailable" } as const;

/**
 * Read-only by contract. In an uncertain combined receipt, do not fall back to
 * the generic status RPC, close the request, or retry the sale from this action.
 * Runtime remains limited to the disposable signed phone lane.
 */
export async function recoverIssuedCrateSaleRehearsal(pending: Pending) {
  if (!pending || !isUuid(pending.requestId) || !isUuid(pending.sessionOwnerId) ||
      !pending.reviewed || typeof pending.reviewed !== "object" ||
      !canRehearseIssuedCrateSale({
        businessId: pending.businessId,
        disposable: process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        ci: process.env.GITHUB_ACTIONS,
        writes: process.env.DEPOTFLOW_ISSUED_CRATE_E2E_WRITE,
      })) return unavailable;
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || user?.id !== pending.sessionOwnerId) return unavailable;
    const { data, error } = await supabase.rpc("check_business_sale_change_and_extra_crate", {
      p_business_id: pending.businessId, p_request_id: pending.requestId,
    });
    if (error) return unavailable;
    const verified = readIssuedCrateSaleRecovery(data, pending.reviewed);
    if (!verified) return unavailable;
    return { kind: "saved", ...verified, receipt: sharedDepotReceiptPath(pending.businessId, verified.saleId) } as const;
  } catch {
    return unavailable;
  }
}


export async function saveIssuedCrateSaleRehearsal(
  scope:{ businessId:string; sessionOwnerId:string },requestId:string,draft:SaleDraft,
) {
  const uncertain = { error:"Check the original sale before trying it again.",code:"save_uncertain" } as const;
  if (!scope || !draft || !canRehearseIssuedCrateSale({
      businessId:scope.businessId,disposable:process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
      supabaseUrl:process.env.NEXT_PUBLIC_SUPABASE_URL,ci:process.env.GITHUB_ACTIONS,
      writes:process.env.DEPOTFLOW_ISSUED_CRATE_E2E_WRITE,
  })) return uncertain;
  try {
    const input=prepareIssuedCrateRehearsalSale(scope,requestId,draft);
    const result=await saveBusinessSale(input);
    if (result.kind==="saved") return {recovered:{saleId:result.sale.id,newlySaved:true}} as const;
    return {error:result.message,code:result.kind==="rejected"?"sale_not_saved":"save_uncertain"} as const;
  } catch { return uncertain; }
}
