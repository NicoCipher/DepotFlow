import type { EmptiesMatchResult } from "./sale-empties.ts";
import { hasUnmatchedSaleEmpties } from "./sale-empties.ts";

const MAX_AMOUNT = 2_147_483_647;

type CrateDepositTerms = {
  crateTypeId: string;
  pockets: number;
  completeAmount: number | null;
  crateOnlyAmount: number | null;
};

export type SaleDepositTerms = {
  // Supplied by the current depot's owner-managed rate source, never another shop.
  crates: readonly CrateDepositTerms[];
  bottleAmount: number | null;
};

export type DepositComponent = {
  productId: string;
  kind: "complete-set" | "bare-crate" | "loose-bottle";
  quantity: number;
  unitAmount: number;
  amount: number;
};

type DepositQuote =
  | { state: "ready"; amount: number; components: DepositComponent[] }
  | { state: "blocked"; reason: "unresolved-returns" | "unknown-crate" | "invalid-quantity" | "invalid-terms" | "price-missing" | "amount-too-large"; productId?: string; kind?: DepositComponent["kind"] };

const count = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_AMOUNT;

/**
 * A refundable-deposit preview only, separate from the drink sale total.
 * No charge, obligation, or cash movement is written here. Any future writer
 * must recompute from current depot terms and the verified returns, not trust
 * the preview. Complete sets are formed only within each exact drink line.
 */
export function quoteSaleDeposit(result: EmptiesMatchResult, terms: SaleDepositTerms): DepositQuote {
  if (hasUnmatchedSaleEmpties(result)) return { state: "blocked", reason: "unresolved-returns" };
  const rates = new Map<string, CrateDepositTerms>();
  for (const rate of terms.crates) {
    if (!rate.crateTypeId || rates.has(rate.crateTypeId) || !Number.isInteger(rate.pockets)
        || rate.pockets < 1 || rate.pockets > 120) return { state: "blocked", reason: "invalid-terms" };
    rates.set(rate.crateTypeId, rate);
  }
  const seen = new Set<string>();
  const components: DepositComponent[] = [];
  let amount = 0;
  for (const line of result.lines) {
    const { productId, cratesOwed, bottlesOwed, cratesOut, bottlesOut, cratesSettled, bottlesSettled } = line;
    if (!productId || seen.has(productId) || ![cratesOwed, bottlesOwed, cratesOut, bottlesOut, cratesSettled, bottlesSettled].every(count)
        || cratesOwed !== cratesOut - cratesSettled || bottlesOwed !== bottlesOut - bottlesSettled || (bottlesOwed > 0 && !line.bottleType))
      return { state: "blocked", reason: "invalid-quantity", productId };
    seen.add(productId);
    if (!cratesOwed && !bottlesOwed) continue;
    const rate = cratesOwed ? rates.get(line.crateTypeId) : undefined;
    if (cratesOwed && !rate) return { state: "blocked", reason: "unknown-crate", productId };
    const whole = rate ? Math.min(cratesOwed, Math.floor(bottlesOwed / rate.pockets)) : 0;
    const charge: readonly [DepositComponent["kind"], number, number | null | undefined][] = [
      ["complete-set", whole, rate?.completeAmount],
      ["bare-crate", cratesOwed - whole, rate?.crateOnlyAmount],
      ["loose-bottle", bottlesOwed - whole * (rate?.pockets ?? 0), terms.bottleAmount],
    ];
    for (const [kind, quantity, unitAmount] of charge) {
      if (!quantity) continue;
      if (unitAmount == null || unitAmount === 0) return { state: "blocked", reason: "price-missing", productId, kind };
      if (!count(unitAmount)) return { state: "blocked", reason: "invalid-terms", productId };
      const lineAmount = quantity * unitAmount;
      if (!count(lineAmount) || !count(amount + lineAmount))
        return { state: "blocked", reason: "amount-too-large", productId };
      components.push({ productId, kind, quantity, unitAmount, amount: lineAmount });
      amount += lineAmount;
    }
  }
  return { state: "ready", amount, components };
}
