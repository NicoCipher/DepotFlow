/** Purchase discovery and stock are separate: catalogue IDs never act as product IDs. */
export type CataloguePurchaseChoice = { id: string; name: string; image: string | null; firstPurchase?: { units: number; ready: boolean; alreadySetUp: boolean } };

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

export function firstCataloguePurchaseKey(ownerId: string, depotId: string, catalogueId: string) {
  return `depotflow:catalogue-purchase:v1:${ownerId}:${depotId}:${catalogueId}`;
}
