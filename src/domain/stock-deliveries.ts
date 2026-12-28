import { isSealedPurchaseKind, purchasePackageLabel, type SealedPurchaseKind, type CataloguePurchaseChoice } from "./purchase-catalogue.ts";
import { breweryLabels, type Brewery } from "./brewery-surplus-empty-stock.ts";

export type CompatibleEmpty = { id: string; name: string; before: number };
// The depot's published option must bind the exact Tiger SKU to its existing
// Radler crate. Size and family alone never establish that relationship.
function tigerSets(id: string | null, option?: CataloguePurchaseChoice["firstPurchase"]) {
  const binding = option?.planned?.tigerNb;
  if (!binding || !id || !option?.ready || option.packKind !== undefined || option.units !== 20 ||
      binding.catalogueId !== id || !binding.crateId || binding.crateId !== option.planned?.crateId ||
      !Number.isSafeInteger(binding.sets) || binding.sets < 0) return undefined;
  return binding.sets;
}

export function canUsePurchaseOnlyNbPool(product: {
  catalogueId: string | null; purchaseOnly: boolean; units: number; returnable: boolean;
  family: string | null; pockets: number | null; variant: string | null; legacy: boolean;
  crateId?: string | null; bottleType?: string | null; option?: CataloguePurchaseChoice["firstPurchase"];
}): boolean {
  const tiger = product.variant === "nb-radler20" && product.bottleType === "Tiger" &&
    product.option?.alreadySetUp === true && product.option.planned?.crateId === product.crateId &&
    tigerSets(product.catalogueId, product.option) !== undefined;
  const medium = product.catalogueId === "8c0fed6f-0241-4f32-b8fa-a35b16da2e69" && product.variant === "medium-heineken20";
  return (medium || tiger) &&
    product.purchaseOnly && product.returnable && product.units === 20 &&
    product.family === "NB" && product.pockets === 20 &&
    !product.legacy;
}
/** Offer an explicit shortcut only for the released purchase-only Medium NB rule. */
export function mediumNbQuickSelection(
  product: Pick<DeliveryProduct, "catalogueId" | "purchaseOnly" | "returnable" | "brewery" | "returnedSets">,
  crates: number,
  fullOut: number,
  reservedNbSets: number,
) {
  if (product.catalogueId !== "8c0fed6f-0241-4f32-b8fa-a35b16da2e69" ||
      !product.purchaseOnly || !product.returnable || product.brewery !== "NB" ||
      fullOut !== 0 || !Number.isSafeInteger(crates) || crates <= 0 ||
      !Number.isSafeInteger(reservedNbSets) || reservedNbSets < 0 ||
      !Number.isSafeInteger(product.returnedSets) || (product.returnedSets ?? 0) - reservedNbSets < crates) return null;
  return { fullCratesOut: String(crates), returnedOut: String(crates), swapOut: "" };
}
export function canExchangeIdentifiedIBCrates(
  target: { name: string | null; family: string | null; pockets: number | null },
  source: { name: string | null; family: string | null; pockets: number | null },
) {
  if (target.family !== "International Breweries" || source.family !== target.family) return false;
  const keys = new Set([target, source].map(crate => `${crate.name}:${crate.pockets}`));
  return keys.has("Trophy crate:12") && keys.has("Flying Fish crate:20");
}

export type DeliveryProduct = {
  id: string;
  catalogueId?: string | null;
  purchaseOnly?: boolean;
  firstCatalogueId?: string;
  packKind?: SealedPurchaseKind;
  name: string;
  image: string | null;
  crateTypeId: string | null;
  crateName: string;
  bottlesPerCrate: number;
  stock: number;
  empties: number;
  brewery?: Brewery;
  returnedSets?: number;
  compatibleEmpty?: CompatibleEmpty;
  returnable: boolean;
  bottleType?: string | null;
  emptyBottles?: number;
};

export type DeliveryEntry = { productId: string; crates: string; cost: string; loose?: number; outCrates?: string; fullCratesOut?: string; outBottles?: string; returnedOut?: string; swapOut?: string };
export type DeliveryLine = {
  product_id: string;
  catalogue_id?: string;
  crates: number;
  cost_per_crate: number;
  loose_bottles?: number;
  full_crates_out?: number;
  extra_crates_out?: number;
  empty_bottles_out?: number;
  expected_empty_bottles?: number;
  brewery_returns_out?: number;
  expected_brewery_returns?: number;
  alternate_crate_id?: string;
  alternate_crates_out?: number;
  expected_alternate_crates?: number;
  crate_type_id: string | null;
  bottles_per_crate: number;
  expected_stock: number;
  expected_empties: number;
  expects_empties: boolean;
};
export type DeliveryReceipt = {
  id: string;
  receivedOn: string;
  total: number;
  lines: { productId: string; name: string; crates: number; costPerCrate: number; subtotal: number; looseBottles?: number; extraCratesOut?: number; fullCratesOut?: number; emptyBottlesOut?: number; breweryReturnsOut?: number; brewery?: Brewery; alternateCratesOut?: number; alternateCrateName?: string; alternateCrateTypeId?: string; bottlesPerCrate?: number; returnable?: boolean; packKind?: SealedPurchaseKind }[];
};

export function positiveWhole(value: string, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const result = Number(trimmed);
  return Number.isSafeInteger(result) && result >= 1 && result <= max ? result : null;
}

export function purchaseLineCost(crates: number, loose: number, perCrate: number, cost: number) {
  return (crates * cost * 100 + Math.round(loose * cost * 100 / perCrate)) / 100;
}

export function purchaseCount(crates: string, loose: number, product: DeliveryProduct) {
  const whole = crates === "" || /^0+$/.test(crates) ? 0 : positiveWhole(crates, product.firstCatalogueId ? 100000 : 2147483647);
  if (whole === null || !Number.isSafeInteger(loose) || loose < 0 || loose >= product.bottlesPerCrate ||
      ((!product.returnable || product.firstCatalogueId) && loose > 0) || whole + loose === 0) return null;
  return whole;
}

export function purchaseQuantity(crates: number, loose: number, perCrate: number, returnable = true, packKind?: SealedPurchaseKind) {
  const units = packKind ? purchasePackageLabel(packKind) : returnable ? "crate" : "pack";
  const whole = crates ? `${crates} ${units}${crates === 1 ? "" : "s"}` : "";
  if (!loose) return whole;
  const fraction = loose * 4 / perCrate;
  const label = fraction === 1 ? "¼" : fraction === 2 ? "½" : fraction === 3 ? "¾" : null;
  if (label) return `${crates ? `${crates} + ` : ""}${label} crate`;
  return [whole, `${loose} ${loose === 1 ? "bottle" : "bottles"}`].filter(Boolean).join(" + ");
}

export function emptyOutCount(value = "") {
  return value === "" || /^0+$/.test(value) ? 0 : positiveWhole(value, 2147483647);
}

export function reviewDelivery(entries: DeliveryEntry[], products: DeliveryProduct[], draftEmpties = false) {
  if (entries.length < 1 || entries.length > 50) throw new Error("Add 1 to 50 drinks to this delivery.");
  const byId = new Map(products.map(product => [product.id, product]));
  const used = new Set<string>();
  const mixed = entries.some(entry => byId.get(entry.productId)?.firstCatalogueId);
  const items = entries.map(entry => {
    const product = byId.get(entry.productId);
    if (!product || used.has(product.id)) throw new Error("Choose each available drink once.");
    used.add(product.id);
    if (product.returnable && !product.crateTypeId && !product.firstCatalogueId) throw new Error(`No verified crate for ${product.name}.`);
    const loose = entry.loose ?? 0;
    const crates = purchaseCount(entry.crates, loose, product);
    const cost = positiveWhole(entry.cost, 999999999);
    if (crates === null || cost === null) throw new Error(`Enter the crates and cost per crate for ${product.name}.`);
    const subtotal = purchaseLineCost(crates, loose, product.bottlesPerCrate, cost);
    if (subtotal > 999999999999 || product.stock + crates * product.bottlesPerCrate + loose > 2147483647)
      throw new Error(`Check the quantity and cost for ${product.name}.`);
    const explicitFullOut = entry.fullCratesOut !== undefined && entry.fullCratesOut !== "";
    if (mixed && product.returnable && crates > 0 && !draftEmpties && !explicitFullOut)
      throw new Error(`Enter how many full empties went out for ${product.name}.`);
    const fullOut = explicitFullOut ? emptyOutCount(entry.fullCratesOut) : product.returnable && !product.purchaseOnly && !mixed ? crates : 0;
    const outCrates = emptyOutCount(entry.outCrates);
    const outBottles = emptyOutCount(entry.outBottles);
    const returnedOut = emptyOutCount(entry.returnedOut);
    const swapOut = emptyOutCount(entry.swapOut);
    if (outCrates === null || outBottles === null || returnedOut === null || swapOut === null ||
        fullOut === null || fullOut > crates || (product.firstCatalogueId && fullOut > 0 && !product.crateTypeId) || (explicitFullOut && !product.returnable) ||
        (swapOut > 0 && (!product.returnable || !product.compatibleEmpty || swapOut + returnedOut > fullOut)) ||
        (returnedOut > 0 && (!product.returnable || !product.brewery || returnedOut > fullOut)) ||
        (!loose && (outCrates || outBottles)))
      throw new Error(`Check what went out for ${product.name}.`);
    return { product, crates, loose, cost, subtotal, outCrates, outBottles, returnedOut, swapOut, fullOut, explicitFullOut };
  });
  const byCrate = new Map<string, { id: string; name: string; before: number; used: number }>();
  const returnedByBrewery = new Map<Brewery, { brewery: Brewery; name: string; before: number; used: number }>();
  const byBottle = new Map<string, number>();
  const lines: DeliveryLine[] = [...items].sort((a, b) =>
    (a.product.crateTypeId ?? "").localeCompare(b.product.crateTypeId ?? "") || a.product.id.localeCompare(b.product.id),
  ).map(({ product, crates, loose, cost, outCrates, outBottles, returnedOut, swapOut, fullOut, explicitFullOut }) => {
    let expectedEmpties = 0;
    let expectedReturns = 0;
    const brewery = product.brewery;
    if (brewery && returnedOut) {
      let pool = returnedByBrewery.get(brewery);
      if (!pool) {
        pool = { brewery, name: breweryLabels[brewery], before: product.returnedSets ?? 0, used: 0 };
        returnedByBrewery.set(brewery, pool);
      }
      expectedReturns = pool.before - pool.used;
      if (returnedOut > expectedReturns) throw new Error(`Not enough returned ${pool.name} sets. Check the quantities for all drinks in this purchase.`);
      pool.used += returnedOut;
    }
    const exact = fullOut - returnedOut - swapOut + outCrates;
    if (product.returnable && product.crateTypeId && (exact || returnedOut || swapOut)) {
      let group = byCrate.get(product.crateTypeId);
      if (!group) {
        group = { id: product.crateTypeId, name: product.crateName, before: product.empties, used: 0 };
        byCrate.set(product.crateTypeId, group);
      }
      expectedEmpties = group.before - group.used;
      if (exact > expectedEmpties && !draftEmpties)
        throw new Error(`Not enough matching empty crates for ${product.name}. Check what went out and select any returned sets the supplier accepted.`);
      group.used += exact;
    }
    let expectedAlternate = 0;
    const alternative = product.compatibleEmpty;
    if (alternative && swapOut) {
      let group = byCrate.get(alternative.id);
      if (!group) {
        group = { id: alternative.id, name: alternative.name, before: alternative.before, used: 0 };
        byCrate.set(alternative.id, group);
      }
      expectedAlternate = group.before - group.used;
      if (swapOut > expectedAlternate)
        throw new Error(`Not enough ${group.name} empties. Check the quantities for all drinks in this purchase.`);
      group.used += swapOut;
    }
    let expectedEmptyBottles = 0;
    if (outBottles > 0) {
      const type = product.bottleType;
      expectedEmptyBottles = type ? (byBottle.get(type) ?? product.emptyBottles ?? 0) : 0;
      if (!type || outBottles > expectedEmptyBottles) throw new Error(`Not enough matching empty bottles for ${product.name}.`);
      byBottle.set(type, expectedEmptyBottles - outBottles);
    }
    return {
      product_id: product.id, ...(product.firstCatalogueId ? { catalogue_id: product.firstCatalogueId } : {}), crates, ...((explicitFullOut || ((product.purchaseOnly || mixed) && product.returnable)) ? { full_crates_out: fullOut } : {}), ...(loose ? { loose_bottles: loose, extra_crates_out: outCrates,
        empty_bottles_out: outBottles, expected_empty_bottles: expectedEmptyBottles } : {}), cost_per_crate: cost, crate_type_id: product.crateTypeId,
      ...(swapOut ? { alternate_crate_id: alternative!.id, alternate_crates_out: swapOut, expected_alternate_crates: expectedAlternate } : {}),
      ...(returnedOut ? { brewery_returns_out: returnedOut, expected_brewery_returns: expectedReturns } : {}),
      bottles_per_crate: product.bottlesPerCrate, expected_stock: product.stock, expected_empties: expectedEmpties, expects_empties: product.returnable,
    };
  });
  return {
    items, lines, empties: [...byCrate.values()], returnedEmpties: [...returnedByBrewery.values()],
    returnsOut: [...returnedByBrewery.values()].reduce((sum, item) => sum + item.used, 0),
    crates: items.filter(item => item.product.returnable).reduce((sum, item) => sum + item.crates, 0),
    packs: items.filter(item => !item.product.returnable).reduce((sum, item) => sum + item.crates, 0),
    bottlesOut: items.reduce((sum, item) => sum + item.outBottles, 0),
    cratesOut: [...byCrate.values()].reduce((sum, item) => sum + item.used, 0),
    loose: items.reduce((sum, item) => sum + item.loose, 0),
    total: items.reduce((sum, item) => sum + Math.round(item.subtotal * 100), 0) / 100,
  };
}

/** Offer the common whole-brewery exchange, without guessing a partial mix. */
export function completeBreweryChoices(items: Pick<ReturnType<typeof reviewDelivery>["items"][number],
  "product" | "crates" | "returnedOut" | "swapOut" | "fullOut">[]) {
  const groups = new Map<Brewery, { brewery: Brewery; label: string; available: number; required: number;
    selected: number; hasSwap: boolean; quantities: Record<string, number> }>();
  for (const { product, fullOut, returnedOut, swapOut } of items) {
    if (!product.returnable || !product.brewery || !fullOut) continue;
    const brewery = product.brewery;
    const available = product.returnedSets ?? 0;
    const group = groups.get(brewery) ?? {
      brewery, label: breweryLabels[brewery], available, required: 0, selected: 0, hasSwap: false,
      quantities: Object.create(null) as Record<string, number>,
    };
    group.available = Math.min(group.available, available);
    group.required += fullOut;
    group.selected += returnedOut;
    group.hasSwap ||= swapOut > 0;
    group.quantities[product.id] = fullOut;
    groups.set(brewery, group);
  }
  return [...groups.values()].filter(group => group.available > 0).map(group => ({
    ...group, canUseAll: !group.hasSwap && group.required <= group.available,
  }));
}

type PurchaseItem = Pick<ReturnType<typeof reviewDelivery>["items"][number], "product" | "crates">;

/** These are actual sets from the shared brewery balance, not identified crates. */
export function pooledPurchaseGroups(items: PurchaseItem[]) {
  const full = items.filter(({ product, crates }) => product.returnable && product.crateTypeId && crates > 0);
  return completeBreweryChoices(full.map(item => ({ ...item, fullOut: item.crates, returnedOut: 0, swapOut: 0 })))
    .map(group => ({ ...group, max: Math.min(group.available, group.required) }));
}

export function applyPooledPurchaseCounts(entries: DeliveryEntry[], items: PurchaseItem[], counts: Partial<Record<Brewery, string>>) {
  const groups = new Map(pooledPurchaseGroups(items).map(group => [group.brewery, group]));
  const remaining = new Map<Brewery, number>();
  for (const [key, value] of Object.entries(counts)) {
    const brewery = key as Brewery;
    const count = emptyOutCount(value);
    const group = groups.get(brewery);
    if (!group || count === null || count > group.max)
      throw new Error(group ? `Enter up to ${group.max} complete ${group.label} sets.` : "That brewery balance cannot be used for this purchase.");
    remaining.set(brewery, count);
  }
  const allocations = new Map<string, number>();
  for (const { product, crates } of [...items].sort((a, b) =>
    (a.product.crateTypeId ?? "").localeCompare(b.product.crateTypeId ?? "") || a.product.id.localeCompare(b.product.id))) {
    if (!product.returnable || crates <= 0) continue;
    const brewery = product.brewery;
    const pending = brewery && product.crateTypeId ? remaining.get(brewery) ?? 0 : 0;
    const count = Math.min(crates, pending);
    allocations.set(product.id, count);
    if (brewery && count) remaining.set(brewery, pending - count);
  }
  return entries.map(({ productId, crates, cost, loose }) => {
    const count = allocations.get(productId);
    return { productId, crates, cost, loose, ...(count !== undefined ? { fullCratesOut: String(count) } : {}),
      ...(count ? { returnedOut: String(count) } : {}) };
  });
}

export function purchaseReceiptBreweryTotals(lines: DeliveryReceipt["lines"]) {
  const counts = new Map<Brewery, number>();
  for (const { brewery, breweryReturnsOut } of lines) {
    if (!brewery || !Object.hasOwn(breweryLabels, brewery) || !breweryReturnsOut) continue;
    counts.set(brewery, (counts.get(brewery) ?? 0) + breweryReturnsOut);
  }
  return Object.keys(breweryLabels).flatMap(key => {
    const brewery = key as Brewery;
    const used = counts.get(brewery);
    return used ? [{ brewery, name: breweryLabels[brewery], used }] : [];
  });
}

export function readDeliveryReceipt(value: unknown): DeliveryReceipt | null {
  if (!value || typeof value !== "object") return null;
  const r = value as DeliveryReceipt;
  if (typeof r.id !== "string" || typeof r.receivedOn !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(r.receivedOn) || !Number.isFinite(r.total) ||
      !Array.isArray(r.lines) || !r.lines.length || r.lines.length > 50 ||
      r.lines.some(l => !l || typeof l.name !== "string" || typeof l.productId !== "string" ||
        !Number.isSafeInteger(l.crates) || l.crates < 0 ||
        !Number.isSafeInteger(l.looseBottles ?? 0) || (l.looseBottles ?? 0) < 0 ||
        (l.looseBottles ? !l.bottlesPerCrate || l.looseBottles >= l.bottlesPerCrate || l.returnable !== true : l.crates < 1) ||
        (l.fullCratesOut !== undefined && (!Number.isSafeInteger(l.fullCratesOut) || !l.returnable ||
          l.fullCratesOut < 0 || l.fullCratesOut > l.crates)) ||
        !Number.isSafeInteger(l.breweryReturnsOut ?? 0) || (l.breweryReturnsOut ?? 0) < 0 ||
        (l.breweryReturnsOut !== undefined && (l.breweryReturnsOut > (l.fullCratesOut ?? l.crates) || !l.returnable || !l.brewery || !Object.hasOwn(breweryLabels, l.brewery))) ||
        !Number.isSafeInteger(l.alternateCratesOut ?? 0) || (l.alternateCratesOut ?? 0) < 0 ||
        (l.alternateCratesOut !== undefined && (!l.returnable || typeof l.alternateCrateName !== "string" || typeof l.alternateCrateTypeId !== "string" ||
          l.alternateCratesOut + (l.breweryReturnsOut ?? 0) > (l.fullCratesOut ?? l.crates))) ||
        (l.packKind !== undefined && (!isSealedPurchaseKind(l.packKind) || l.returnable !== false ||
          l.fullCratesOut !== undefined || !Number.isSafeInteger(l.bottlesPerCrate) || (l.bottlesPerCrate ?? 0) <= 0 ||
          Boolean(l.extraCratesOut || l.emptyBottlesOut || l.breweryReturnsOut || l.alternateCratesOut))) ||
        !Number.isSafeInteger(l.costPerCrate) || l.costPerCrate < 1 ||
        l.subtotal !== purchaseLineCost(l.crates, l.looseBottles ?? 0, l.bottlesPerCrate ?? 1, l.costPerCrate)) ||
      r.total !== r.lines.reduce((sum, l) => sum + Math.round(l.subtotal * 100), 0) / 100) return null;
  return r;
}

export type DeliveryAttempt = { requestId: string; receivedOn: string; receipt: DeliveryReceipt | null; matches: boolean };
export function readDeliveryAttempt(value: unknown): DeliveryAttempt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Partial<DeliveryAttempt>;
  if (typeof r.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(r.requestId) ||
      typeof r.receivedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.receivedOn) ||
      typeof r.matches !== "boolean") return null;
  const receipt = r.receipt === null ? null : readDeliveryReceipt(r.receipt);
  if (r.receipt !== null && (!receipt || receipt.id !== r.requestId || receipt.receivedOn !== r.receivedOn)) return null;
  return { requestId: r.requestId, receivedOn: r.receivedOn, receipt, matches: r.matches };
}

export function deliveryMoney(value: number) {
  return `₦${value.toLocaleString("en-NG", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function plannedPurchaseProducts(catalogue: CataloguePurchaseChoice[] | null): DeliveryProduct[] {
  return (catalogue ?? []).flatMap(row => {
    const pack = row.firstPurchase, planned = pack?.planned;
    if (!pack?.ready || pack.alreadySetUp || !planned) return [];
    const nb = tigerSets(row.id, pack);
    if ((row.name === "Tiger" || planned.tigerNb !== undefined) && (nb === undefined || row.name !== "Tiger" || planned.guinnessSets !== undefined)) return [];
    return [{id:planned.id, catalogueId:row.id, firstCatalogueId:row.id, packKind:pack.packKind, purchaseOnly:true,
      name:row.name, image:row.image, crateTypeId:planned.crateId, crateName:planned.crateName,
      bottlesPerCrate:pack.units, stock:0, empties:planned.empties, returnable:!pack.packKind,
      ...(nb!==undefined ? { brewery:"NB" as const,returnedSets:nb,bottleType:"Tiger" } : {}),
      ...(planned.guinnessSets!==undefined ? { brewery:"GN" as const,returnedSets:planned.guinnessSets } : {})}];
  });
}
