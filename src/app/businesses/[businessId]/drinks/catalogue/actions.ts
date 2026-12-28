"use server";
import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { parseSharedDrinkSelection } from "@/domain/depot-drink-draft";
import { createClient } from "@/lib/supabase/server";

export async function saveSharedDrinkSelection(businessId: string, revision: string | null, ids: string[]) {
  if (!isUuid(businessId) || (revision !== null && !isUuid(revision)) ||
      !Array.isArray(ids) || ids.length < 1 || ids.length > 250 || !ids.every(isUuid)) {
    return {ok: false as const, message: "Select at least one drink before saving."};
  }
  const supabase = await createClient();
  const result = await supabase.rpc("save_depot_opening_drink_selection", {
    p_business_id:businessId,p_revision:revision,p_ids:ids,
  });
  if (result.error?.code === "40001") return {ok:false as const, message:"The depot list changed on another device. Reload before saving."};
  const selection = result.error ? null : parseSharedDrinkSelection(result.data);
  if (!selection?.revision || selection.ids.length !== ids.length || ids.some(id=>!selection.ids.includes(id))) return {ok:false as const,message:"Couldn’t confirm the save. Your existing counts are still saved."};
  const path=`/businesses/${businessId}/drinks`;
  for (const suffix of ["","/catalogue","/count-list"]) revalidatePath(path+suffix);
  return {ok:true as const, selection};
}
