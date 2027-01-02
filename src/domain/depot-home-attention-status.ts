// A missing result is not a verified zero and should not inflate the count
// of actionable tasks. Keep working checks and links visible independently.
export function depotHomeAttentionStatus({ firstPriceCount, retailPriceCount, lowStockCount }: {
  firstPriceCount: number | null;
  retailPriceCount: number | null;
  lowStockCount: number | null;
}): string | null {
  const pricesUnavailable = firstPriceCount === null || retailPriceCount === null;
  if (lowStockCount === null && pricesUnavailable) return "Stock and pricing alerts couldn't be checked. You can still open Stock and Selling price.";
  if (lowStockCount === null) return "Low stock couldn't be checked. Open Stock to review counts.";
  if (pricesUnavailable) return "Some price alerts couldn't be checked. Open Selling price to review.";
  return null;
}
