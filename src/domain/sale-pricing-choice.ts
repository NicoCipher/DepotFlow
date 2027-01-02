export type SaleSellingMode = "retail" | "wholesale";
export type SalePricingContract = "legacy" | "exact";

export const chooseSalePricingMessage = "Choose Retail or Wholesale before pricing this sale.";
export const confirmLinePricingMessage = "Open the drinks already in this sale and confirm their pricing before continuing.";
export const legacyWholesaleLooseMessage = "This checkout cannot use wholesale prices for loose bottles. Choose Retail for bottles or keep this line to whole and partial crates.";
export const retailCratePricingMessage = "Retail uses bottles only. Choose Wholesale for whole or partial crates.";

export function acceptedSaleSellingMode(value: unknown): SaleSellingMode | undefined {
  return value === "retail" || value === "wholesale" ? value : undefined;
}

/** The old exact checkout persisted priceMode even when an operator never chose it. */
export function confirmedSaleLineMode(line: {priceMode?:unknown;confirmedPriceMode?:unknown} | undefined): SaleSellingMode | undefined {
  const previous = acceptedSaleSellingMode(line?.priceMode);
  return previous && previous === line?.confirmedPriceMode ? previous : undefined;
}

export function saleLinePricingIssue(contract: SalePricingContract, mode: unknown, quantity: unknown, loosePriceMode?: unknown): string | null {
  const selected = acceptedSaleSellingMode(mode);
  if (!selected) return confirmLinePricingMessage;
  if (!quantity || typeof quantity !== "object") return confirmLinePricingMessage;
  const { crates, fraction, eighths = 0, bottles } = quantity as Record<string, unknown>;
  if (![crates, fraction, eighths, bottles].every(value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0))
    return "Check the quantities for this drink.";
  if (loosePriceMode !== undefined && (contract !== "exact" || loosePriceMode !== "retail" || selected !== "wholesale" || Number(crates) < 1 || Number(bottles) < 1 || fraction !== 0 || eighths !== 0)) return "Retail price for loose bottles requires whole crates plus loose bottles.";
  if (selected === "retail" && (crates !== 0 || fraction !== 0 || eighths !== 0)) return retailCratePricingMessage;
  if (selected === "wholesale" && contract === "legacy" && bottles !== 0) return legacyWholesaleLooseMessage;
  return null;
}

/** Prepared, positively chosen modes only. Do not use this gate for receipt recovery. */
export function checkoutPricingIssue(draft: unknown, contract: SalePricingContract): string | null {
  if (!draft || typeof draft !== "object") return chooseSalePricingMessage;
  const { salePricingChoice, lines } = draft as { salePricingChoice?: unknown; lines?: unknown };
  if (!acceptedSaleSellingMode(salePricingChoice)) return chooseSalePricingMessage;
  if (!Array.isArray(lines) || !lines.length) return "Add a drink to the sale.";
  for (const line of lines) {
    if (!line || typeof line !== "object") return confirmLinePricingMessage;
    const issue = saleLinePricingIssue(contract, confirmedSaleLineMode(line), line.quantity, line.loosePriceMode);
    if (issue) return issue;
  }
  return null;
}
