export function readCatalogueCrateLabels(input: unknown) {
  const labels = new Map<string, { label: string; pockets: number }>();
  if (!input || typeof input !== "object") return labels;
  const { version, drinks } = input as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || !Array.isArray(drinks)) return labels;
  const seen = new Set<string>();
  for (const row of drinks) {
    if (!row || typeof row.catalogueId !== "string") continue;
    if (seen.has(row.catalogueId)) return new Map<string, { label: string; pockets: number }>();
    seen.add(row.catalogueId);
    if (typeof row.label !== "string" || !row.label.trim() ||
        !Number.isInteger(row.pockets) || row.pockets < 1 || row.pockets > 120) continue;
    labels.set(row.catalogueId, { label: row.label, pockets: row.pockets });
  }
  return labels;
}
