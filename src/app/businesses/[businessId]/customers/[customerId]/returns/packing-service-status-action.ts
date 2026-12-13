"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isConfiguredPackingAccountDepot } from "@/domain/packing-account-access";
import { packingServicePendingKey, parsePendingPackingService, readPackingServiceStatus, type PackingServiceScope } from "@/domain/packing-service-pending";
import { createClient } from "@/lib/supabase/server";

export async function checkRegisteredPackingService(input: PackingServiceScope, pending: unknown) {
  const request = parsePendingPackingService(pending);
  if (!request || !input || !packingServicePendingKey(input) ||
    !isConfiguredPackingAccountDepot(input.businessId, process.env.DEPOTFLOW_PACKING_ACCOUNT_DEPOT)) return "unknown";
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || user?.id !== input.actorId) return "unknown";
  const client = supabase as SupabaseClient;
  const scope = { p_business: input.businessId, p_customer: input.customerId, p_sale: input.saleId, p_request: request.requestId };
  const response = request.kind === "return"
    ? await client.rpc("owner_check_registered_packing_return", {
        ...scope, p_type: request.crateTypeId, p_qty: 1, p_reviewed: request.outstanding,
      })
    : await client.rpc("owner_check_registered_packing_refund", {
        ...scope, p_return: request.returnId, p_amount: request.amount, p_method: request.method,
      });
  return response.error ? "unknown" : readPackingServiceStatus(input, request, response.data);
}
