"use server";

import type { SaleProduct } from "@/domain/sale-builder";
import { isUuid } from "@/domain/ids";
import { ownerSession } from "@/lib/auth/owner";
import { getDepotPageSession, readDepotPageMemberships } from "@/lib/businesses/depot-page-session";
import type { createClient } from "@/lib/supabase/server";

export type PriceRow = Pick<SaleProduct, "id" | "name" | "size" | "full_crate_price" | "bottle_price">;
export type HomeSellingPrices = { ok: true; prices: PriceRow[] } | { ok: false };
type Client = Awaited<ReturnType<typeof createClient>>;
const pageSize = 1000;

// Only project selling fields; the business tag is checked server-side and dropped.
async function readPrices(supabase: Client, scope: { depot: string } | { excludedDepots: string[] }): Promise<HomeSellingPrices> {
  const prices: PriceRow[] = [];
  const seenShopIds = new Set<string>();
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from("products").select("id,business_id,name,size,full_crate_price,bottle_price")
      .eq("is_active", true).order("name").order("id").range(offset, offset + pageSize - 1);
    if ("depot" in scope) {
      query = query.eq("business_id", scope.depot);
    } else if (scope.excludedDepots.length > 0) {
      query = query.or("business_id.is.null,business_id.not.in.(" + scope.excludedDepots.join(",") + ")");
    }
    const { data, error } = await query;
    if (error || !data) return { ok: false };
    for (const { business_id, ...price } of data) {
      if ("depot" in scope) {
        if (business_id !== scope.depot) return { ok: false };
      } else if (business_id !== null) {
        if (scope.excludedDepots.includes(business_id)) return { ok: false };
        seenShopIds.add(business_id);
        if (seenShopIds.size > 1) return { ok: false };
      }
      prices.push(price);
    }
    if (data.length < pageSize) return { ok: true, prices };
  }
}

/** On demand so Home does not fetch or serialize the full catalogue. */
export async function loadHomeSellingPrices(businessId: string | null): Promise<HomeSellingPrices> {
  if (businessId === null) {
    const legacy = await ownerSession();
    if (!legacy.allowed || !legacy.user) return { ok: false };
    // Product RLS is shared by both owner models. An owner may own the original
    // shop AND a new depot, so RLS alone is not an original-shop filter.
    const { data, error } = await readDepotPageMemberships(legacy.supabase);
    if (error || !data || data.length >= 100 || data.some(r => !isUuid(r.business_id))) return { ok: false };
    const excludedDepots = [...new Set(data.map(r => r.business_id))].sort();
    const result = await readPrices(legacy.supabase, { excludedDepots });
    if (!result.ok) return result;
    // Do not return an unscoped result if the ownership list changed during the read.
    const rechecked = await legacy.supabase.rpc("list_my_businesses_for_setup");
    if (rechecked.error || !rechecked.data || rechecked.data.length >= 100) return { ok: false };
    const current = [...new Set(rechecked.data.map(r => r.business_id))].sort();
    return JSON.stringify(current) === JSON.stringify(excludedDepots) ? result : { ok: false };
  }

  if (typeof businessId !== "string" || !isUuid(businessId)) return { ok: false };
  const { supabase, user, authError } = await getDepotPageSession();
  if (authError || !user) return { ok: false };
  const { data, error } = await readDepotPageMemberships(supabase);
  if (error || !data?.some(r => r.business_id === businessId && r.member_kind === "owner" && r.business_status === "active")) {
    return { ok: false };
  }
  return readPrices(supabase, { depot: businessId });
}
