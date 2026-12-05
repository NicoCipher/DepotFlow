"use server";
import { revalidatePath } from "next/cache";
import { isOpeningPackKind } from "@/domain/depot-bulk-counts";
import { parseOpeningPrice, parseOpeningPriceDrafts } from "@/domain/depot-opening-prices";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

type Line={id:string;revision:string|null;kind:string;units:number;cost:string;selling:string;loose:string};
export async function saveOpeningPrices(businessId:string,selection:string,rows:Line[]) {
  if (!isUuid(businessId)||!isUuid(selection)||!Array.isArray(rows)||rows.length<1||rows.length>250)
    return {ok:false as const,message:"Reload the price list before saving."};
  const lines=[];
  for(const row of rows){
    if (!row||!isUuid(row.id)||(row.revision!==null&&!isUuid(row.revision))||!isOpeningPackKind(row.kind)||
      !Number.isInteger(row.units)||row.units<1||row.units>120||
      [row.cost,row.selling,row.loose].some(x=>typeof x!=="string"||x.length>16))
      return {ok:false as const,message:"Reload the price list before saving."};
    const cost=parseOpeningPrice(row.cost,true),selling=parseOpeningPrice(row.selling),loose=parseOpeningPrice(row.loose);
    if (!selling||(row.cost.trim()&&cost===null)||(row.loose.trim()&&loose===null))
      return {ok:false as const,message:"Use ₦50 steps for selling prices. Cost can be any whole naira amount or left blank."};
    lines.push({...row,cost,selling,loose});
  }
  const db=await createClient();
  const result=await db.rpc("save_depot_opening_price_drafts",{p_business_id:businessId,p_selection_revision:selection,p_lines:lines});
  if(result.error?.code==="40001") return {ok:false as const,message:"A price, pack, or drink list changed. Nothing in this batch was saved. Reload before trying again."};
  const data=result.error?null:parseOpeningPriceDrafts(result.data);
  if(!data||!lines.every(x=>data.rows.some(r=>r.id===x.id&&r.cost===x.cost&&r.selling===x.selling&&r.loose===x.loose)))
    return {ok:false as const,message:"Couldn’t confirm the batch. Reload to check before trying again."};
  revalidatePath(`/businesses/${businessId}/drinks`);
  revalidatePath(`/businesses/${businessId}/drinks/opening-prices`);
  return {ok:true as const,data};
}
