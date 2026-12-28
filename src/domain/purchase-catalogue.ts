export type SealedPurchaseKind = "carton_cans" | "pack_bottles";

export function isSealedPurchaseKind(value: unknown): value is SealedPurchaseKind {
  return value === "carton_cans" || value === "pack_bottles";
}

export function purchasePackageLabel(kind: SealedPurchaseKind | undefined) {
  return kind === "carton_cans" ? "carton" : kind === "pack_bottles" ? "pack" : "crate";
}

/** Purchase discovery and stock are separate: catalogue IDs never act as product IDs. */
export type CataloguePurchaseChoice = { id: string; name: string; image: string | null; firstPurchase?: { units: number; ready: boolean; alreadySetUp: boolean; packKind?: SealedPurchaseKind; planned?: {id: string; crateId: string | null; crateName: string; empties: number; guinnessSets?: number; tigerNb?: {catalogueId:string; crateId:string; sets:number}} } };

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
    // A verified Tiger already appears in the shared planned cart. Missing
    // or inconsistent bindings may never fall back to the older pack form.
    if (product.name === "Tiger" || product.firstPurchase?.planned?.tigerNb !== undefined) {
      unavailable.push(product);
      continue;
    }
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
