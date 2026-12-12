export type SealedPurchaseKind = "carton_cans" | "pack_bottles";

export function isSealedPurchaseKind(value: unknown): value is SealedPurchaseKind {
  return value === "carton_cans" || value === "pack_bottles";
}

export function purchasePackageLabel(kind: SealedPurchaseKind | undefined) {
  return kind === "carton_cans" ? "carton" : kind === "pack_bottles" ? "pack" : "crate";
}

/** Purchase discovery and stock are separate: catalogue IDs never act as product IDs. */
export type CataloguePurchaseChoice = { id: string; name: string; image: string | null; firstPurchase?: { units: number; ready: boolean; alreadySetUp: boolean; packKind?: SealedPurchaseKind } };

export function purchaseCatalogueMatches(name: string, query: string): boolean {
  const terms = query.normalize("NFKC").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const label = name.normalize("NFKC").toLowerCase();
  return terms.every(word => label.includes(word));
}

export function unavailablePurchaseChoices(
  catalogue: readonly CataloguePurchaseChoice[],
  ready: readonly { catalogueId?: string | null }[],
  query = "",
): CataloguePurchaseChoice[] {
  const availableIds = new Set(ready.map(p => p.catalogueId).filter(Boolean));
  return catalogue.filter(p => !availableIds.has(p.id) && purchaseCatalogueMatches(p.name, query));
}

export function classifyCataloguePurchaseChoices(
  catalogue: readonly CataloguePurchaseChoice[],
  listed: readonly { catalogueId?: string | null }[],
  query: string,
  firstPurchaseAvailable: boolean,
) {
  const first: CataloguePurchaseChoice[] = [];
  const unavailable: CataloguePurchaseChoice[] = [];
  for (const product of unavailablePurchaseChoices(catalogue, listed, query)) {
    if (firstPurchaseAvailable && product.firstPurchase?.ready && !product.firstPurchase.alreadySetUp) {
      first.push(product);
    } else {
      unavailable.push(product);
    }
  }
  return { first, unavailable };
}

export function firstCataloguePurchaseKey(ownerId: string, depotId: string, catalogueId: string) {
  return `depotflow:catalogue-purchase:v1:${ownerId}:${depotId}:${catalogueId}`;
}

// App-side mirror of the receiving contracts, not a source of inventory
// authority. Unpublished drinks still need a ready server purchase option.
export function purchaseOnlyNbPoolIdentity(catalogueId: string | null, units: number) {
  if (units !== 20) return null;
  switch (catalogueId) {
    case "8c0fed6f-0241-4f32-b8fa-a35b16da2e69": return "medium-heineken20";
    case "2293e9e3-f9a3-4216-940d-07a644710868": return "nb-radler20";
    default: return null;
  }
}
