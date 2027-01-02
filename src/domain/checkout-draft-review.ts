import { exactDraftQuote, exactQuantityPreview } from "./exact-checkout-draft.ts";
import type { ExactCheckoutPriceVersion } from "./exact-checkout-review.ts";
import { revalidateSaleDraft, type SaleCatalog, type SaleDraft } from "./sale-builder.ts";
import { checkoutPricingIssue } from "./sale-pricing-choice.ts";

// The active basket and paused list must use the same catalogue and rounding contract.
// A null version means the checkout uses legacy (non-exact) pricing.
export function reviewCheckoutDraft(draft: SaleDraft, catalog: SaleCatalog, version: ExactCheckoutPriceVersion | null) {
  if (version === null) return revalidateSaleDraft(draft, catalog);
  return revalidateSaleDraft(draft, catalog, {
    validate(product, line) {
      if (line.priceMode !== "wholesale" && line.priceMode !== "retail")
        throw new Error("Reopen this drink and select Wholesale or Retail.");
      return exactQuantityPreview(product, line.quantity, line.priceMode, version, line.loosePriceMode);
    },
    total: () => Number(exactDraftQuote(draft.lines, catalog.products, version).totalKobo) / 100,
  });
}

export function pausedSalePreview(draft: SaleDraft, catalog: SaleCatalog, version: ExactCheckoutPriceVersion | null) {
  const { warnings, total } = reviewCheckoutDraft(draft, catalog, version);
  if (!draft.lines.length) return { warnings, total: undefined };
  const issue = checkoutPricingIssue(draft, version === null ? "legacy" : "exact");
  if (issue) return { warnings: [issue], total: undefined };
  return { warnings, total: warnings.length ? undefined : total };
}
