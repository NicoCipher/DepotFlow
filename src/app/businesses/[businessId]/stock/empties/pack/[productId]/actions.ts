"use server";

import { revalidatePath } from "next/cache";
import { checkConfirmedEmptySets, parseEmptySetSave, saveConfirmedEmptySets, type Receipt } from "@/domain/owner-empty-set-submit";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";
import { ownerEmptySetsRpc } from "@/lib/depot/owner-empty-set-assembly";

type Result = {status:"saved";receipt:Receipt} | {status:"uncertain"|"review_stock"|"sign_in"|"invalid"};

export async function submitOwnerEmptySets(actor: string, raw: unknown, operation: "save"|"check"): Promise<Result> {
  const args = parseEmptySetSave(raw);
  if (!args || !isUuid(actor) || (operation !== "save" && operation !== "check")) return {status:"invalid"};
  const client = await createClient();
  const auth = await client.auth.getUser();
  if (auth.error || auth.data.user?.id !== actor) return {status:"sign_in"};
  const rpc = ownerEmptySetsRpc(client);
  if (operation === "check") {
    return checkConfirmedEmptySets(args, async ids => {
      const r = await rpc("check_owner_empty_set_assembly",ids);
      return r.error ? null : r.data;
    });
  }
  try {
    const {data,error} = await rpc("save_owner_empty_set_assembly",args);
    // PostgreSQL rejected this save (including any same-key replay) before it
    // could mutate stock. Transport errors never authorize a fresh request.
    if (error?.code === "40001") return {status:"review_stock"};
    if (error) return {status:"uncertain"};
    const result = await saveConfirmedEmptySets(args,async () => data);
    if (result.status === "saved") {
      revalidatePath(`/businesses/${args.p_business}/stock`);
      revalidatePath(`/businesses/${args.p_business}/stock/empties`);
    }
    return result;
  } catch {
    return {status:"uncertain"};
  }
}
