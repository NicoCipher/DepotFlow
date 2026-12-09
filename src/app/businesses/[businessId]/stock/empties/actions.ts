"use server";

import { revalidatePath } from "next/cache";
import { breweries, parseBreweryCounts, type BreweryCounts } from "@/domain/brewery-surplus-empty-stock";
import { isUuid } from "@/domain/ids";
import { brewerySurplusRpc } from "@/lib/depot/brewery-surplus-empty-stock";
import { createClient } from "@/lib/supabase/server";

export type SurplusSaveResult = { ok: true } | { ok: false; message: string };

export async function saveBrewerySurplus(
  businessId: string, actorId: string, receiptId: string, surplus: BreweryCounts,
): Promise<SurplusSaveResult> {
  if (![businessId, actorId, receiptId].every(isUuid)) return { ok: false, message: "Choose a saved return." };
  const counts = parseBreweryCounts(surplus, 9999);
  if (!counts || !Object.keys(counts).length) return { ok: false, message: "Enter the number of complete sets left over." };
  const client = await createClient();
  const auth = await client.auth.getUser();
  if (auth.error || auth.data.user?.id !== actorId) return { ok: false, message: "Sign in to the same owner account and try again." };
  const { data, error } = await brewerySurplusRpc(client)("record_brewery_surplus_empty_stock", {
    p_business_id: businessId, p_intake_request_id: receiptId, p_surplus: counts,
  });
  if (error?.code === "23505") return { ok: false, message: "This return was already posted. Reload to see your empty stock." };
  if (error?.code === "22023") return { ok: false, message: "The surplus cannot be more than the complete sets on this return." };
  const saved = data && typeof data === "object" && "surplus" in data ? parseBreweryCounts(data.surplus, 9999) : null;
  if (error || !data || typeof data !== "object" || !("requestId" in data) || data.requestId !== receiptId ||
      !saved || breweries.some((brewery) => saved[brewery] !== counts[brewery])) {
    return { ok: false, message: "Couldn’t confirm the save. Try again with the same numbers; they won’t be added twice." };
  }
  revalidatePath(`/businesses/${businessId}/stock`);
  revalidatePath(`/businesses/${businessId}/stock/empties`);
  return { ok: true };
}
