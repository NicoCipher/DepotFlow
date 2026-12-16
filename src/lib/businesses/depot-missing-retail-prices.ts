import "server-only";
import { depotMissingRetailPriceIds } from "@/domain/depot-missing-retail-prices";
import type { createClient } from "@/lib/supabase/server";

export async function readDepotMissingRetailPrices(
  supabase: Awaited<ReturnType<typeof createClient>>,
  businessId: string,
): Promise<string[] | null> {
  // Both call sites verify an active owner first. Keep this a narrow RLS
  // read; a missing price alone must never write stock, a price, or a task.
  const {data, error, count} = await supabase.from("products")
    .select("id,business_id,bottles_per_crate,bottles_returnable,bottle_type,bottle_price,crate_type:crate_types!products_crate_type_id_fkey(business_id,name,is_legacy,pocket_count,empty_family),stock!stock_product_id_fkey!inner(total_bottles)", {count: "exact"})
    .eq("business_id", businessId).eq("is_active", true)
    .or("bottle_price.is.null,bottle_price.eq.0").gt("stock.total_bottles", 0)
    .order("id").limit(1000);
  if (error || !data || count !== data.length || data.some(row => row.business_id !== businessId ||
    (row.crate_type !== null && row.crate_type.business_id !== businessId))) return null;
  return depotMissingRetailPriceIds(data.map(row => ({...row, available: row.stock?.total_bottles ?? null})));
}
