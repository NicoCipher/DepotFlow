import { readBareCrateLines } from "./depot-bare-crate-recovery.ts";
import { quoteSaleDeposit, readSaleDepositAgreement } from "./sale-deposit-quote.ts";
import type { DepositComponent, SaleDepositTerms, SaleDepositAgreement } from "./sale-deposit-quote.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";

const MAX_AMOUNT = 2_147_483_647;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type DrinkComponent = DepositComponent & { origin: "drink"; componentKey: string };
type CarryComponent = {
  origin: "carry-crate";
  componentKey: string;
  crateTypeId: string;
  pockets: number;
  kind: "bare-crate";
  quantity: number;
  unitAmount: number;
  amount: number;
  customAmount?: number;
};
type CombinedComponent = DrinkComponent | CarryComponent;

/**
 * Isolated per-piece preview contract only; no writer is enabled here.
 * Reuse the ordinary drink shortage, then price physically distinct extra
 * outgoing crates exactly once. Return policy for mixed complete sets remains
 * a separate business decision, not an inferred relationship between SKUs.
 */
export function quoteCombinedCarryDeposit(
  shortage: EmptiesMatchResult,
  terms: SaleDepositTerms,
  carrySelection: unknown,
  agreement: SaleDepositAgreement,
) {
  const parsedAgreement = readSaleDepositAgreement(agreement);
  if (!parsedAgreement || parsedAgreement.refundPolicy !== "per-piece")
    return { state: "blocked", reason: "unsupported-agreement" } as const;
  const carry = readBareCrateLines(carrySelection);
  if (!carry) return { state: "blocked", reason: "invalid-carry-selection" } as const;
  const drinkQuote = quoteSaleDeposit(
    { ...shortage, lines: [...shortage.lines].sort((a, b) => compare(a.productId, b.productId)) },
    terms, { pricing: "fixed", refundPolicy: "per-piece" },
  );
  if (drinkQuote.state === "blocked") return drinkQuote;
  const components: CombinedComponent[] = drinkQuote.components.map(c => ({
    ...c, origin: "drink", componentKey: `drink:${c.productId}:${c.kind}`,
  }));
  let standardAmount = drinkQuote.amount;
  for (const line of carry) {
    const rate = terms.crates.find(r => r.crateTypeId === line.crateTypeId);
    if (!rate || rate.pockets !== line.pocketCount)
      return { state: "blocked", reason: "unknown-carrier", crateTypeId: line.crateTypeId } as const;
    const unit = rate.crateOnlyAmount;
    if (unit == null || !Number.isSafeInteger(unit) || unit <= 0 || unit > MAX_AMOUNT)
      return { state: "blocked", reason: "invalid-carrier-rate", crateTypeId: line.crateTypeId } as const;
    const amount = line.quantity * unit;
    if (!Number.isSafeInteger(amount) || amount > MAX_AMOUNT || standardAmount + amount > MAX_AMOUNT)
      return { state: "blocked", reason: "amount-too-large" } as const;
    standardAmount += amount;
    components.push({
      origin: "carry-crate", componentKey: `carry:${line.crateTypeId}:bare-crate`,
      crateTypeId: line.crateTypeId, pockets: line.pocketCount, kind: "bare-crate",
      quantity: line.quantity, unitAmount: unit, amount,
    });
  }
  const custom = parsedAgreement.pricing === "custom" ? parsedAgreement.customAmount : undefined;
  if (custom !== undefined) {
    let cumulative = BigInt(0);
    let prior = BigInt(0);
    for (const c of components) {
      cumulative += BigInt(c.amount);
      const allocated = BigInt(custom) * cumulative / BigInt(standardAmount);
      c.customAmount = Number(allocated - prior);
      c.amount = c.customAmount;
      prior = allocated;
    }
  }
  return { state: "ready", amount: custom ?? standardAmount, components } as const;
}
