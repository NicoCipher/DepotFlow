import "server-only";
import { readPurchaseVisibleStock } from "@/domain/purchase-stock-rollout";
import { parseBreweryCounts, type Brewery } from "@/domain/brewery-surplus-empty-stock";

import { catalogueImageUrl, currentProductImage } from "@/domain/product-images";
import { canExchangeIdentifiedIBCrates, canUsePurchaseOnlyNbPool, type DeliveryProduct } from "@/domain/stock-deliveries";
import { isUuid } from "@/domain/ids";
import { isSealedPurchaseKind, type CataloguePurchaseChoice } from "@/domain/purchase-catalogue";
import type { createClient } from "@/lib/supabase/server";

type PurchaseOption = NonNullable<CataloguePurchaseChoice["firstPurchase"]>;
type PurchaseOptions = () => Promise<Map<string, PurchaseOption>>;
type Db = Awaited<ReturnType<typeof createClient>>;

export async function purchaseProducts(db: Db, scope: string, returnedStock?: unknown, includePurchaseOnly = false,
  purchaseOptions: PurchaseOptions = purchaseOptionsLoader(db, includePurchaseOnly ? scope : null),
): Promise<DeliveryProduct[]> {
  const returned = parseBreweryCounts(returnedStock);
  const [inventory, empties, bottles] = await Promise.all([
    readPurchaseVisibleStock(include => db.from("products")
      .select("id,name,size,image_url,catalogue_product_id,is_active,bottles_per_crate,bottles_returnable,bottle_type,crate_type_id,product_catalogue(image_path),crate_types!products_crate_type_id_fkey(name,pocket_count,empty_family,variant,is_legacy),stock!stock_product_id_fkey(total_bottles)")
      .eq("business_id", scope)
      .or(include ? "is_active.eq.true,purchase_only.eq.true" : "is_active.eq.true").order("name").order("id"), includePurchaseOnly),
    db.from("empty_crate_stock").select("crate_type_id,quantity,crate_types!empty_crate_stock_crate_type_id_fkey(name,pocket_count,empty_family)").eq("business_id", scope),
    db.from("empty_bottle_stock").select("bottle_type,quantity").eq("business_id", scope),
  ]);
  if (inventory.error || !inventory.data || empties.error || bottles.error) throw new Error("Couldn’t load the drinks and empty crates for this depot.");
  // Reuse the same request-local policy for eligible pooled purchases.
  const hasGuinnessCandidates = includePurchaseOnly && (returned?.GN ?? 0)>0
    && inventory.data.some(p => !p.is_active && p.bottles_returnable && p.catalogue_product_id
       && p.crate_types?.empty_family==="Guinness");
  const hasTigerCandidates = includePurchaseOnly && (returned?.NB ?? 0)>0
    && inventory.data.some(p => !p.is_active && p.bottles_returnable && p.catalogue_product_id
       && p.bottle_type==="Tiger" && p.crate_types?.variant==="nb-radler20");
  const first = hasGuinnessCandidates || hasTigerCandidates ? await purchaseOptions() : undefined;
  const counts = new Map(empties.data.map(row => [row.crate_type_id, row.quantity]));
  const looseCounts = new Map(bottles.data.map(row => [row.bottle_type, row.quantity]));
  return inventory.data
    .map(p => {
      const crateTypeId = (p as { crate_type_id: string | null }).crate_type_id;
      const family = p.crate_types?.empty_family;
      const brewery: Brewery | undefined = family === "NB" ? "NB" :
        family === "International Breweries" ? "IB" : family === "Guinness" ? "GN" : undefined;
      const crate = p.crate_types;
      const policy = p.catalogue_product_id ? first?.get(p.catalogue_product_id) : undefined;
      const canUseVerifiedGuinness = brewery==="GN" && crateTypeId!==null &&
        policy?.alreadySetUp===true && policy.ready && policy.planned?.crateId===crateTypeId &&
        policy.planned.guinnessSets!==undefined;
      const canUsePool = p.is_active || canUseVerifiedGuinness || Boolean(crate && canUsePurchaseOnlyNbPool({
        catalogueId:p.catalogue_product_id,purchaseOnly:p.is_active===false,units:p.bottles_per_crate,returnable:p.bottles_returnable,
        crateId:crateTypeId,bottleType:p.bottle_type,option:policy,
        family:crate.empty_family,pockets:crate.pocket_count,variant:crate.variant,legacy:crate.is_legacy,
      }));
      const matches = returned && crate && p.bottles_returnable ? empties.data.filter(row => {
        const other = row.crate_types;
        return !!other && canExchangeIdentifiedIBCrates(
          { name: crate.name, family: crate.empty_family, pockets: crate.pocket_count },
          { name: other.name, family: other.empty_family, pockets: other.pocket_count },
        );
      }) : [];
      const alternative = matches.length === 1 ? matches[0] : undefined;
      return ({
      id: p.id, purchaseOnly: p.is_active === false, catalogueId: p.catalogue_product_id, name: [p.name, p.size].filter(Boolean).join(" "), image: currentProductImage(p),
      crateTypeId, crateName: p.crate_types?.name ?? "Matching empties", bottlesPerCrate: p.bottles_per_crate,
      stock: p.stock?.total_bottles ?? 0, empties: crateTypeId ? counts.get(crateTypeId) ?? 0 : 0, returnable: p.bottles_returnable,
      brewery: returned && p.bottles_returnable && canUsePool ? brewery : undefined,
      compatibleEmpty: alternative?.crate_types ? { id: alternative.crate_type_id, name: alternative.crate_types.name, before: alternative.quantity } : undefined,
      returnedSets: returned && brewery && canUsePool ? returned[brewery] ?? 0 : 0,
      bottleType: p.bottle_type, emptyBottles: p.bottle_type ? looseCounts.get(p.bottle_type) ?? 0 : 0,
      });
    });
}

/** Request-local reuse of the same verified catalogue policy for all cart rows. */
export function purchaseOptionsLoader(db: Db, scope: string | null): PurchaseOptions {
  let pending: ReturnType<PurchaseOptions> | undefined;
  return () => pending ??= readPurchaseOptions(db, scope);
}

async function readPurchaseOptions(db: Db, scope: string | null) {
  const readOptions = db.rpc.bind(db) as unknown as (name: "first_catalogue_purchase_options",
    args: {p_business_id: string}) => Promise<{data: unknown; error: unknown}>;
  const options = scope === null ? null : await readOptions("first_catalogue_purchase_options", {p_business_id: scope});
  const first = new Map<string, PurchaseOption>();
  if (options && !options.error && Array.isArray(options.data)) {
    for (const row of options.data) if (row && typeof row.id === "string" &&
      Number.isSafeInteger(row.units) && row.units >= 1 && row.units <= 120 &&
      typeof row.ready === "boolean" && typeof row.alreadySetUp === "boolean" && !first.has(row.id)) {
      first.set(row.id, {units: row.units, ready: row.ready, alreadySetUp: row.alreadySetUp,
        ...(isSealedPurchaseKind(row.packKind) ? {packKind: row.packKind} : {}),
        ...(typeof row.plannedProductId === "string" && isUuid(row.plannedProductId) &&
          (row.plannedCrateId === null || (typeof row.plannedCrateId === "string" && isUuid(row.plannedCrateId))) &&
          Number.isSafeInteger(row.plannedEmptyCount) && row.plannedEmptyCount >= 0
          ? { planned: {id:row.plannedProductId,crateId:row.plannedCrateId,
              crateName:typeof row.plannedCrateName === "string" ? row.plannedCrateName : "Matching empties",
              empties:row.plannedEmptyCount,
              ...(row.plannedTigerNb != null ? {tigerNb:{
                catalogueId:row.plannedTigerNb.catalogueId, crateId:row.plannedTigerNb.crateId,
                sets:row.plannedTigerNb.sets,
              }} : {}),
              ...(Number.isSafeInteger(row.plannedGuinnessSets) && row.plannedGuinnessSets>=0
                ? {guinnessSets:row.plannedGuinnessSets} : {})} } : {})});
    }
  }
  return first;
}

/** Shared, read-only names and images. Never use a catalogue ID as a stock ID. */
export async function purchaseCatalogueChoices(
  db: Db, scope: string | null, purchaseOptions: PurchaseOptions = purchaseOptionsLoader(db, scope),
): Promise<CataloguePurchaseChoice[] | null> {
  const [result, first] = await Promise.all([
    db.from("product_catalogue").select("id,name,image_path").order("name").order("id").range(0, 500),
    purchaseOptions(),
  ]);
  if (result.error || !result.data.length || result.data.length > 500) return null;
  return result.data.map(row => ({ id: row.id, name: row.name, image: catalogueImageUrl(row.image_path), firstPurchase: first.get(row.id) }));
}
