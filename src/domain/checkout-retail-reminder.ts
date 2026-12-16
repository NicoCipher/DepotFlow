/** Never infer retail intent from a product being visible in the catalogue. */
export function isBlockedRetailDrink(mode: unknown, bottlePrice: number | null, setupIssue: unknown) {
  return mode === "retail" && !setupIssue && (bottlePrice === null || bottlePrice === 0);
}
