"use server";

import { canRunCrateCountRehearsal } from "@/domain/depot-crate-count-rehearsal";
import { readPendingDepotCrateCount, type PendingDepotCrateCount } from "@/domain/depot-crate-count-recovery";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

type LookupArgs = { p_business_id: string; p_request_id: string };
type WriteArgs = LookupArgs & {
  p_crate_type_id: string; p_quantity: number; p_expected_quantity: number; p_business_date: string;
};
type Reply = { ok: true; data: unknown } | { ok: false };
type RpcReply = { data: unknown; error: unknown };
type CrateCountRpc = {
  (name: "count_business_empty_crates", args: WriteArgs): PromiseLike<RpcReply>;
  (name: "check_business_empty_crate_count" | "close_business_empty_crate_count", args: LookupArgs): PromiseLike<RpcReply>;
};

async function openRehearsal(businessId: string, ownerId: string) {
  if (!canRunCrateCountRehearsal({
    ci: process.env.GITHUB_ACTIONS, enabled: process.env.DEPOTFLOW_CRATE_COUNT_E2E,
    loopback: process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, businessId,
  }) || typeof ownerId !== "string" || !isUuid(ownerId) || ownerId !== process.env.DEPOTFLOW_CRATE_COUNT_E2E_OWNER) return null;
  const client = await createClient();
  const auth = await client.auth.getUser();
  if (auth.error || auth.data.user?.id !== ownerId) return null;
  return client;
}

export async function rehearseSaveCrateCount(candidate: PendingDepotCrateCount): Promise<Reply> {
  if (!candidate || typeof candidate.depotId !== "string" || typeof candidate.ownerId !== "string") return { ok: false };
  const scope = { depotId: candidate.depotId, ownerId: candidate.ownerId };
  const parsed = readPendingDepotCrateCount(JSON.stringify(candidate), scope);
  if (parsed.kind !== "pending") return { ok: false };
  const client = await openRehearsal(scope.depotId, scope.ownerId);
  if (!client) return { ok: false };
  const { count } = parsed;
  const { data, error } = await (client.rpc.bind(client) as unknown as CrateCountRpc)("count_business_empty_crates", {
    p_business_id: count.depotId, p_request_id: count.requestId, p_crate_type_id: count.crateTypeId,
    p_quantity: count.quantity, p_expected_quantity: count.expectedQuantity, p_business_date: count.businessDate,
  });
  return error ? { ok: false } : { ok: true, data };
}

async function resolveRehearsalCount(
  action: "check_business_empty_crate_count" | "close_business_empty_crate_count",
  businessId: string, ownerId: string, requestId: string,
): Promise<Reply> {
  if (typeof requestId !== "string" || !isUuid(requestId)) return { ok: false };
  const client = await openRehearsal(businessId, ownerId);
  if (!client) return { ok: false };
  const { data, error } = await (client.rpc.bind(client) as unknown as CrateCountRpc)(action, {
    p_business_id: businessId, p_request_id: requestId,
  });
  return error ? { ok: false } : { ok: true, data };
}

export async function rehearseCheckCrateCount(businessId: string, ownerId: string, requestId: string): Promise<Reply> {
  return resolveRehearsalCount("check_business_empty_crate_count", businessId, ownerId, requestId);
}

export async function rehearseCloseCrateCount(businessId: string, ownerId: string, requestId: string): Promise<Reply> {
  return resolveRehearsalCount("close_business_empty_crate_count", businessId, ownerId, requestId);
}
