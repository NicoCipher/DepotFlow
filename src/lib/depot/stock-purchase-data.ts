import "server-only";
import { parseBreweryCounts, type Brewery } from "@/domain/brewery-surplus-empty-stock";

import { currentProductImage } from "@/domain/product-images";
import { canExchangeIdentifiedIBCrates, type DeliveryProduct } from "@/domain/stock-deliveries";
import type { createClient } from "@/lib/supabase/server";

export async function purchaseProducts(db: Awaited<ReturnType<typeof createClient>>, scope: string, returnedStock?: unknown): Promise<DeliveryProduct[]> {
  const returned = parseBreweryCounts(returnedStock);
  const [inventory, empties, bottles] = await Promise.all([
    db.from("products")
      .select("id,name,size,image_url,bottles_per_crate,bottles_returnable,bottle_type,crate_type_id,product_catalogue(image_path),crate_types!products_crate_type_id_fkey(name,pocket_count,empty_family),stock!stock_product_id_fkey(total_bottles)")
      .eq("business_id", scope).eq("is_active", true).order("name").order("id"),
    db.from("empty_crate_stock").select("crate_type_id,quantity,crate_types!empty_crate_stock_crate_type_id_fkey(name,pocket_count,empty_family)").eq("business_id", scope),
    db.from("empty_bottle_stock").select("bottle_type,quantity").eq("business_id", scope),
  ]);
  if (inventory.error || empties.error || bottles.error) throw new Error("Couldn’t load the drinks and empty crates for this depot.");
  const counts = new Map(empties.data.map(row => [row.crate_type_id, row.quantity]));
  const looseCounts = new Map(bottles.data.map(row => [row.bottle_type, row.quantity]));
  return inventory.data
    .map(p => {
      const family = p.crate_types?.empty_family;
      const brewery: Brewery | undefined = family === "NB" ? "NB" :
        family === "International Breweries" ? "IB" : family === "Guinness" ? "GN" : undefined;
      const crate = p.crate_types;
      const matches = returned && crate && p.bottles_returnable ? empties.data.filter(row => {
        const other = row.crate_types;
        return !!other && canExchangeIdentifiedIBCrates(
          { name: crate.name, family: crate.empty_family, pockets: crate.pocket_count },
          { name: other.name, family: other.empty_family, pockets: other.pocket_count },
        );
      }) : [];
      const alternative = matches.length === 1 ? matches[0] : undefined;
      return ({
      id: p.id, name: [p.name, p.size].filter(Boolean).join(" "), image: currentProductImage(p),
      crateTypeId: p.crate_type_id, crateName: p.crate_types?.name ?? "Matching empties", bottlesPerCrate: p.bottles_per_crate,
      stock: p.stock?.total_bottles ?? 0, empties: counts.get(p.crate_type_id) ?? 0, returnable: p.bottles_returnable,
      brewery: returned && p.bottles_returnable ? brewery : undefined,
      compatibleEmpty: alternative?.crate_types ? { id: alternative.crate_type_id, name: alternative.crate_types.name, before: alternative.quantity } : undefined,
      returnedSets: returned && brewery ? returned[brewery] ?? 0 : 0,
      bottleType: p.bottle_type, emptyBottles: p.bottle_type ? looseCounts.get(p.bottle_type) ?? 0 : 0,
      });
    });
}
