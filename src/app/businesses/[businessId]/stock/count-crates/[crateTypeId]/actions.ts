"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/domain/ids";
import { registeredCountActionReceipt, registeredCountCommand } from "@/domain/registered-packing-count-action";
import { createClient } from "@/lib/supabase/server";

async function runRegisteredCountAction(
  operation: "save" | "check", businessId: string, crateTypeId: string, proposal: unknown,
) {
  if (typeof businessId !== "string" || !isUuid(businessId) ||
      typeof crateTypeId !== "string" || !isUuid(crateTypeId)) return null;
  const supabase = await createClient();
  const auth = await supabase.auth.getUser();
  if (auth.error || !auth.data.user) return null;
  const command = registeredCountCommand(operation, {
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
  const { data, error } = operation === "save"
    ? await rpc.rpc("owner_save_registered_packing_count", command.save)
    : await rpc.rpc("check_business_empty_crate_count", command.check);
  return error ? null : registeredCountActionReceipt(data, command.pending);
}

export async function saveRegisteredPackingCount(businessId: string, crateTypeId: string, proposal: unknown) {
  return runRegisteredCountAction("save", businessId, crateTypeId, proposal);
}

export async function checkRegisteredPackingCount(businessId: string, crateTypeId: string, proposal: unknown) {
  return runRegisteredCountAction("check", businessId, crateTypeId, proposal);
}
