"use server";
import { revalidatePath } from "next/cache";
import { isOpeningPackKind } from "@/domain/depot-bulk-counts";
import { parseOpeningPrice, parseOpeningPriceDrafts } from "@/domain/depot-opening-prices";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export async function saveOpeningPrice(businessId: string, selection: string, row: {
  id: string; revision: string|null; kind: string; units: number;
  cost: string; selling: string; loose: string;
}) {
  if (!isUuid(businessId) || !isUuid(selection) || !row || !isUuid(row.id) ||
    (row.revision !== null && !isUuid(row.revision)) || !isOpeningPackKind(row.kind) ||
    !Number.isInteger(row.units) || row.units < 1 || row.units > 120 ||
    [row.cost,row.selling,row.loose].some(x=>typeof x!=="string"))
    return {ok:false as const,message:"Reload the price list before saving."};
  const cost=parseOpeningPrice(row.cost), selling=parseOpeningPrice(row.selling), loose=parseOpeningPrice(row.loose);
  if (!selling || (row.cost.trim() && cost === null) || (row.loose.trim() && loose === null))
    return {ok:false as const,message:"Enter a positive whole naira amount. Cost and loose prices may be blank."};
  const db=await createClient();
  const result=await db.rpc("save_depot_opening_price_draft",{
    p_business_id:businessId,p_catalogue_id:row.id,p_selection_revision:selection,p_revision:row.revision,
    p_kind:row.kind,p_units:row.units,p_cost:cost,p_selling:selling,p_loose:loose,
  });
  if (result.error?.code==="40001") return {ok:false as const,message:"A price, pack, or drink list changed. Reload before saving again."};
  const data=result.error ? null : parseOpeningPriceDrafts(result.data);
  if (!data?.rows.some(r=>r.id===row.id && r.selling===selling && r.cost===cost && r.loose===loose))
    return {ok:false as const,message:"Couldn’t confirm that save. Reload to check the draft before trying again."};
  revalidatePath(`/businesses/${businessId}/drinks`);
  revalidatePath(`/businesses/${businessId}/drinks/opening-prices`);
  return {ok:true as const,data};
}
