import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { currentProductImage } from "@/domain/product-images";
import { walkInChoice } from "@/domain/walk-in-sale";
import type { SaleCatalog } from "@/domain/sale-builder";
import { readCheckoutDepositRates, type CheckoutDepositRates } from "@/domain/checkout-deposit";

export type DepotCheckoutCatalogue =
  | {kind:"unavailable"; message:string}
  | {kind:"ready"; catalog:SaleCatalog; depositRates:CheckoutDepositRates|null};

/**
 * Server-only reader with the authenticated, RLS-constrained client.
 * Callers must first check the current owner, selected active depot and
 * readiness. Every query is scoped; no original-shop data is read.
 */
export async function loadDepotCheckoutCatalogue(
  supabase: Awaited<ReturnType<typeof createClient>>,
  businessId: string,
): Promise<DepotCheckoutCatalogue> {
  const [pr,cr,crateResult,swapResult,depositRateResult,walkIn]=await Promise.all([
    supabase.from("products").select("id,business_id,name,size,image_url,catalogue_product_id,bottles_per_crate,full_crate_price,half_crate_price,quarter_crate_price,bottle_price,is_active,crate_type_id,bottles_returnable,bottle_type,crate_type:crate_types!products_crate_type_id_fkey(business_id,name,is_legacy,pocket_count,empty_family),stock!stock_product_id_fkey(total_bottles),product_catalogue(image_path)")
      .eq("business_id",businessId).eq("is_active",true).order("name").order("id"),
    supabase.from("customers").select("id,business_id,name,phone,empties_deposit_required")
      .eq("business_id",businessId).is("archived_at",null).order("name").order("id"),
    supabase.from("crate_types").select("id,business_id,name,is_legacy,pocket_count")
      .eq("business_id",businessId).eq("is_legacy",false).order("name").order("id"),
    supabase.from("crate_swap_rules").select("business_id,owed_crate_type_id,returned_crate_type_id")
      .eq("business_id",businessId).order("owed_crate_type_id").order("returned_crate_type_id"),
    supabase.rpc("owner_checkout_deposit_rates",{p_business_id:businessId}),
    supabase.rpc("can_record_walk_in_sale",{p_business_id:businessId}),
  ]);
  if(pr.error||cr.error||pr.data?.some(p=>p.business_id!==businessId||
    (p.crate_type!==null && p.crate_type.business_id!==businessId))||
    cr.data?.some(c=>c.business_id!==businessId))
    return {kind:"unavailable",message:"Could not verify this depot's sales catalogue. New checkout is unavailable."};

  if(crateResult.error||swapResult.error||
    crateResult.data?.some(row=>row.business_id!==businessId)||
    swapResult.data?.some(row=>row.business_id!==businessId))
    return {kind:"unavailable",message:"Could not verify this depot's empty-container rules. New checkout is unavailable."};

  const depositRates=depositRateResult.error?null:readCheckoutDepositRates(depositRateResult.data);
  const crateIds=new Set((crateResult.data??[]).map(crate=>crate.id));
  const catalog:SaleCatalog={
    products:(pr.data??[]).flatMap(p=>{
      const available=p.stock?.total_bottles??null;
      if(available===null||!Number.isSafeInteger(available)||available<0) return [];
      return [{
        id:p.id,name:p.name,size:p.size,image_url:p.catalogue_product_id && !p.product_catalogue ? null : currentProductImage(p),
        bottles_per_crate:p.bottles_per_crate,
        full_crate_price:p.full_crate_price,half_crate_price:p.half_crate_price,
        quarter_crate_price:p.quarter_crate_price,bottle_price:p.bottle_price,
        available,crate_type_id:p.crate_type_id??"",
        crate_type:p.crate_type?{
          name:p.crate_type.name,is_legacy:p.crate_type.is_legacy,
          pocket_count:p.crate_type.pocket_count,empty_family:p.crate_type.empty_family,
        }:null,
        bottles_returnable:p.bottles_returnable,bottle_type:p.bottle_type,
      }];
    }),
    customers:[...(!walkIn.error && walkIn.data === true ? [walkInChoice] : []), ...(cr.data??[]).map(c=>({
      id:c.id,name:c.name,phone:c.phone ?? "",empties_deposit_required:c.empties_deposit_required,
    }))],
    crateTypes:(crateResult.data??[]).map(({id,name,is_legacy,pocket_count})=>({id,name,is_legacy,pocket_count})),
    swapRules:(swapResult.data??[]).filter(rule=>crateIds.has(rule.owed_crate_type_id)&&crateIds.has(rule.returned_crate_type_id))
      .map(({owed_crate_type_id,returned_crate_type_id})=>({owed_crate_type_id,returned_crate_type_id})),
    bottleDepositPrice:null,
    crateDepositPrices:[],
  };

  return {kind:"ready",catalog,depositRates};
}
