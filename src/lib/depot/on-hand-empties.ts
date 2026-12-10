import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StockCount } from "@/components/stock-overview";
import type { Database } from "@/types/database";

export async function readOnHandEmpties(db: SupabaseClient<Database>, businessId: string | null) {
  const crateQuery = db.from("empty_crate_stock")
    .select("business_id,crate_type_id,crate_type,quantity,crate_types!empty_crate_stock_crate_type_id_fkey(name,pocket_count,business_id)")
    .gt("quantity", 0).order("crate_type_id").limit(250);
  const bottleQuery = db.from("empty_bottle_stock").select("business_id,bottle_type,quantity")
    .gt("quantity", 0).order("bottle_type").limit(250);
  const [crates, bottles] = await Promise.all(businessId ?
    [crateQuery.eq("business_id", businessId), bottleQuery.eq("business_id", businessId)] :
    [crateQuery.is("business_id", null), bottleQuery.is("business_id", null)]);
  const crateCounts: StockCount[] | null = crates.error || !crates.data || crates.data.length >= 250 ||
    crates.data.some(r => r.business_id !== businessId || (r.crate_types && r.crate_types.business_id !== businessId)) ? null :
    crates.data.map(r => ({ id: r.crate_type_id, name: r.crate_types?.name ?? r.crate_type ?? "Empty crate",
      detail: r.crate_types?.pocket_count ? `${r.crate_types.pocket_count} pockets` : null, quantity: r.quantity }))
      .sort((l, r) => l.name.localeCompare(r.name));
  const bottleCounts: StockCount[] | null = bottles.error || !bottles.data || bottles.data.length >= 250 ||
    bottles.data.some(r => r.business_id !== businessId) ? null :
    bottles.data.map(r => ({ id:r.bottle_type, name:r.bottle_type, quantity:r.quantity }));
  return { crates: crateCounts, bottles: bottleCounts };
}
