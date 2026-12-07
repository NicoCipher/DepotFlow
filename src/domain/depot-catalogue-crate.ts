export type CatalogueCrate = {
  catalogueId: string;
  label: string;
  pockets: number;
  version: number;
  setupReady: boolean;
};

export function parseCatalogueCrates(input: unknown): CatalogueCrate[] {
  if (!input || typeof input !== "object") return [];
  const { version, drinks } = input as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || !Array.isArray(drinks)) return [];
  const seen = new Set<string>();
  const result: CatalogueCrate[] = [];
  for (const row of drinks) {
    if (!row || typeof row.catalogueId !== "string") continue;
    // Ambiguous exact catalogue identities cannot be selected.
    if (seen.has(row.catalogueId)) return [];
    seen.add(row.catalogueId);
    if (typeof row.label !== "string" || !row.label.trim() ||
        !Number.isInteger(row.pockets) || row.pockets < 1 || row.pockets > 120) continue;
    result.push({ catalogueId: row.catalogueId, label: row.label, pockets: row.pockets,
      version, setupReady: row.setupReady === true });
  }
  return result;
}
