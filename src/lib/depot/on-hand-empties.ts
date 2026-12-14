import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StockCount } from "@/components/stock-overview";
import { groupBreweryEmptyDetails } from "@/domain/brewery-empty-details";
import type { Database } from "@/types/database";

export async function readOnHandEmpties(db: SupabaseClient<Database>, businessId: string | null) {
  const crateQuery = db.from("empty_crate_stock")
    .select("business_id,crate_type_id,crate_type,quantity,crate_types!empty_crate_stock_crate_type_id_fkey(name,pocket_count,business_id,empty_family)")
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
  return { crates: crateCounts, bottles: bottleCounts,
    crateFamilies: crateCounts === null ? null : new Map(
      crates.data?.map(row => [row.crate_type_id, row.crate_types?.empty_family ?? null] as const),
    ),
  };
}

export async function readBreweryEmptyDetails(db: SupabaseClient<Database>, businessId: string) {
  const { crates, bottles, crateFamilies } = await readOnHandEmpties(db, businessId);
  const result = bottles?.length ? await db.from("products")
    .select("business_id,bottle_type,empty_family")
    .eq("business_id", businessId).eq("bottles_returnable", true)
    .in("bottle_type", bottles.map(bottle => bottle.id)).limit(501) : null;
  const bottleFamilies = !result ? [] :
    result.error || result.data.length >= 501 || result.data.some(r => r.business_id !== businessId) ? null :
    result.data.flatMap(row => row.bottle_type ? [{ bottleType:row.bottle_type, family:row.empty_family }] : []);
  return groupBreweryEmptyDetails({
    crates: crates && crates.map(row => ({ ...row, family: crateFamilies?.get(row.id) ?? null })),
    bottles, bottleFamilies,
  });
}
