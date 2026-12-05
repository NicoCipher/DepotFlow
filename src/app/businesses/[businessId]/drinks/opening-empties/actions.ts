"use server";
import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { openingBreweryCodes } from "@/domain/opening-brewery-empties";
import { parseOpeningReturns, type ReturnCounts } from "@/domain/opening-returns";
import { createClient } from "@/lib/supabase/server";

export async function saveOpeningReturns(business: string, version: number, revision: string | null, counts: ReturnCounts) {
  const invalid = () => ({ok: false as const, message: "Check your counts, then try again."});
  if (!isUuid(business) || !Number.isSafeInteger(version) || version <= 0 || (revision !== null && !isUuid(revision)) ||
    !counts || typeof counts !== "object" || Array.isArray(counts) || Object.keys(counts).length === 0) return invalid();
  for (const [brewery, rows] of Object.entries(counts)) {
    if (!openingBreweryCodes.some(b => b === brewery) || !rows || Array.isArray(rows) || typeof rows !== "object") return invalid();
    for (const [key, qty] of Object.entries(rows)) {
      if (!/^(complete|crate|bottle):[a-z0-9-]{1,36}$/.test(key) ||
        !Number.isSafeInteger(qty) || qty <= 0 || qty > 999999999) return invalid();
    }
  }
  const supabase = await createClient();
  const result = await supabase.rpc("save_depot_opening_returns", {
    p_business_id: business, p_version: version, p_revision: revision, p_counts: counts,
  });
  if (result.error?.code === "40001") return {ok: false as const, stale: true, message: "Another tab saved a count. Reload before making changes."};
  const snapshot = result.error ? null : parseOpeningReturns(result.data);
  if (!snapshot || !snapshot.revision) return {ok: false as const, message: "Couldn’t confirm the save. Reload to check your saved counts."};
  const path = `/businesses/${business}/drinks`;
  revalidatePath(`${path}/opening-empties`);
  revalidatePath(path);
  return {ok: true as const, snapshot};
}
