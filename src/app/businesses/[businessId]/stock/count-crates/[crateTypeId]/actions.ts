"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/domain/ids";
import { registeredCountActionReceipt, registeredCountCommand } from "@/domain/registered-packing-count-action";
import { createClient } from "@/lib/supabase/server";

async function runRegisteredCountAction(
  operation: "save" | "check" | "close", businessId: string, crateTypeId: string, proposal: unknown,
) {
  if (typeof businessId !== "string" || !isUuid(businessId) ||
      typeof crateTypeId !== "string" || !isUuid(crateTypeId)) return null;
  const supabase = await createClient();
  const auth = await supabase.auth.getUser();
  if (auth.error || !auth.data.user) return null;
  const command = registeredCountCommand(operation === "close" ? "check" : operation, {
    account: process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT,
    count: process.env.DEPOTFLOW_PACKING_COUNT_DEPOT,
    write: process.env.DEPOTFLOW_PACKING_COUNT_WRITE_DEPOT,
  }, { businessId, crateTypeId, ownerId: auth.data.user.id }, proposal);
  if (!command) return null;

  // The database rechecks membership and exact write scope in the
  // transaction. Checked receipts remain recoverable during write pause.
  const rpc = supabase as SupabaseClient;
  if (operation === "save") {
    // Registration binds one request to its reviewed crate without moving
    // stock. A missing confirmation is not permission to attempt a save.
    const intent = await rpc.rpc("owner_register_packing_count_intent", command.save);
    if (intent.error || intent.data !== true) return null;
  }
  const closeScope = {
    p_business: command.pending.businessId, p_type: command.pending.crateTypeId,
    p_request: command.pending.requestId,
  };
  let result = operation === "save"
    ? await rpc.rpc("owner_save_registered_packing_count", command.save)
    : operation === "close"
      ? await rpc.rpc("owner_close_registered_packing_count", closeScope)
      : await rpc.rpc("check_business_empty_crate_count", command.check);
  if (operation === "close" && result.error?.code === "42501") {
    // Only after the same explicit Cancel. The second RPC may close a
    // never-started packing request; it cannot create an ordinary fence.
    result = await rpc.rpc("owner_abandon_unstarted_packing_count", closeScope);
  }
  const { data, error } = result;
  if (error) return null;
  if (operation === "close" && data?.status === "closed" &&
      data.businessId === command.pending.businessId && data.requestId === command.pending.requestId) {
    return { status: "closed" as const, businessId: command.pending.businessId, requestId: command.pending.requestId };
  }
  return registeredCountActionReceipt(data, command.pending);
}

export async function saveRegisteredPackingCount(businessId: string, crateTypeId: string, proposal: unknown) {
  return runRegisteredCountAction("save", businessId, crateTypeId, proposal);
}

export async function checkRegisteredPackingCount(businessId: string, crateTypeId: string, proposal: unknown) {
  return runRegisteredCountAction("check", businessId, crateTypeId, proposal);
}

export async function closeRegisteredPackingCount(
  businessId: string, crateTypeId: string, proposal: unknown, confirmed: unknown,
) {
  if (confirmed !== "close_without_saving") return null;
  return runRegisteredCountAction("close", businessId, crateTypeId, proposal);
}
