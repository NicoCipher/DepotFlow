"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isConfiguredPackingAccountDepot } from "@/domain/packing-account-access";
import { packingServicePendingKey, parsePendingPackingService, readPackingServiceStatus, type PackingServiceScope } from "@/domain/packing-service-pending";
import { createClient } from "@/lib/supabase/server";

/** Records a physical operation or an already-paid refund; does not send money. */
export async function recordRegisteredPackingService(input: PackingServiceScope, pending: unknown, bankRef: unknown) {
  const request = parsePendingPackingService(pending);
  if (!request || !input || !packingServicePendingKey(input) ||
    !isConfiguredPackingAccountDepot(input.businessId, process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT)) return "unknown";
  if (bankRef !== null && typeof bankRef !== "string") return "unknown";
  const ref = typeof bankRef === "string" ? bankRef.trim().toUpperCase() : "";
  if (request.kind === "refund" && request.method === "transfer"
    ? !/^[A-Z0-9][A-Z0-9._/-]{2,79}$/.test(ref)
    : Boolean(ref)) return "unknown";
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || user?.id !== input.actorId) return "unknown";
  const client = supabase as SupabaseClient;
  const scope = { p_business: input.businessId, p_customer: input.customerId, p_sale: input.saleId, p_request: request.requestId };
  const response = request.kind === "return"
    ? await client.rpc("owner_record_registered_packing_return", {
        ...scope, p_type: request.crateTypeId, p_qty: 1, p_reviewed: request.outstanding,
      })
    : await client.rpc("owner_record_registered_packing_refund", {
        ...scope, p_return: request.returnId, p_amount: request.amount, p_method: request.method, p_ref: ref || null,
      });
    if (response.error) return "unknown";
  return readPackingServiceStatus(input, request, { status: "recorded", receipt: response.data }) === "recorded"
    ? "recorded" : "unknown";
}
