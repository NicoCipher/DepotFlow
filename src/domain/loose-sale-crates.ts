import { isUuid } from "./ids.ts";

export type LooseSaleCrateStock = { crateTypeId: string; pocketCount: number; available: number };
export type LooseSaleCrateRequest = { crateTypeId: string; quantity: number };

/**
 * Validate additional physical crates handed out for loose drinks. The caller
 * must obtain exact bare-crate stock from the active depot, not a brewery pool
 * or a client-supplied stock count. This is a read-only quote, not a writer.
 */
export function planLooseSaleCrates(looseBottles: number, requested: readonly LooseSaleCrateRequest[],
  stock: readonly LooseSaleCrateStock[]) {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
  if (!count(looseBottles) || requested.length > 50) throw new Error("Check the loose bottles and crates.");
  if (requested.length && looseBottles === 0) throw new Error("Add loose bottles before including a packing crate.");
  const byType = new Map(stock.map(row => [row.crateTypeId, row]));
  if (requested.length && byType.size !== stock.length) throw new Error("Packing crate stock could not be verified.");
  const seen = new Set<string>();
  let crates = 0;
  let pockets = 0;
  const items = requested.map(({ crateTypeId, quantity }) => {
    const row = byType.get(crateTypeId);
    if (!isUuid(crateTypeId) || !row || !count(row.available) ||
        !count(row.pocketCount) || row.pocketCount === 0 || seen.has(crateTypeId))
      throw new Error("Choose each available packing crate type once.");
    if (!count(quantity) || quantity === 0 || quantity > row.available)
      throw new Error("Check how many of those crates are available.");
    seen.add(crateTypeId);
    crates += quantity;
    pockets += quantity * row.pocketCount;
    if (!Number.isSafeInteger(pockets)) throw new Error("The packing crate count is too large.");
    return { crateTypeId, quantity, expectedAvailable: row.available, pocketCount: row.pocketCount };
  });
  if (crates > looseBottles) throw new Error("Check how many packing crates actually went out.");
  return { items, crates, pockets, looseBottles };
}

export type PackingCrateLoan = {
  id: string; businessId: string; customerId: string; saleId: string; crateTypeId: string;
  issued: number; returned: number;
  /** Original verified amount per packing crate, in whole naira. Zero means no deposit was collected. */
  depositPerCrate: number;
};

export type PackingCrateReturn = {
  requestId: string; loanId: string; businessId: string; customerId: string;
  crateTypeId: string; quantity: number;
};

/**
 * Plan a return of this exact asset, independent of the payment policy. The
 * writer must lock the loan and compare an existing same-request event before
 * calling this for a new return; this function never moves stock or pays a refund.
 */
export function planPackingCrateReturn(loan: PackingCrateLoan, input: PackingCrateReturn) {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
  if (![loan.id, loan.saleId, input.requestId, input.businessId, input.customerId, input.crateTypeId].every(isUuid) ||
      loan.id !== input.loanId || loan.businessId !== input.businessId || loan.customerId !== input.customerId ||
      loan.crateTypeId !== input.crateTypeId)
    throw new Error("Choose a packing crate on this customer's account.");
  if (![loan.issued, loan.returned, loan.depositPerCrate, input.quantity].every(count) ||
      loan.issued < 1 || input.quantity < 1 || input.quantity > loan.issued - loan.returned)
    throw new Error("Enter only the packing crates still owed.");
  const refundEligible = input.quantity * loan.depositPerCrate;
  if (!count(refundEligible)) throw new Error("The refundable deposit amount is too large.");
  return {
    requestId: input.requestId,
    loanId: loan.id,
    crateTypeId: loan.crateTypeId,
    restoredCrates: input.quantity,
    remainingCrates: loan.issued - loan.returned - input.quantity,
    refundEligible,
  };
}

type PackingCrateTerms = { crateTypeId: string; depositRequired: boolean; rateNaira: number | null };

type PackingSaleContext = { businessId: string; customerId: string | null; requestId: string };

/**
 * Canonical packing portion of a named sale's request. The commit must derive
 * loose bottles, verified bare stock and owner deposit terms server-side and
 * persist this portion alongside (not instead of) the existing sale payload.
 * A same-request retry reads and matches the saved snapshot before any stock
 * or rate revalidation: the original sale has already changed that stock.
 */
export function snapshotPackingCrateCheckout(context: PackingSaleContext,
  plan: ReturnType<typeof planLooseSaleCrates>, terms: readonly PackingCrateTerms[],
  collectDeposit: boolean) {
  if (!isUuid(context.businessId) || !isUuid(context.requestId))
    throw new Error("Reload this depot's checkout.");
  if (!plan.items.length) {
    if (collectDeposit) throw new Error("Choose a packing crate before recording its deposit.");
    return null;
  }
  if (!context.customerId || !isUuid(context.customerId))
    throw new Error("Choose a customer to keep track of the packing crate.");
  const rates = new Map(terms.map(term => [term.crateTypeId, term]));
  if (rates.size !== terms.length) throw new Error("Packing crate deposit terms could not be verified.");
  let depositNaira = 0;
  const items = plan.items.map(({crateTypeId, pocketCount, quantity}) => {
    const term = rates.get(crateTypeId);
    if (!term) throw new Error("Packing crate deposit terms could not be verified.");
    if (term.depositRequired && !collectDeposit) throw new Error("Collect the required packing crate deposit.");
    let depositPerCrate = 0;
    if (collectDeposit) {
      const rate = term.rateNaira;
      if (rate === null || !Number.isSafeInteger(rate) || rate < 1)
        throw new Error("Set the refundable deposit for this crate before collecting it.");
      depositPerCrate = rate;
    }
    depositNaira += quantity * depositPerCrate;
    if (!Number.isSafeInteger(depositNaira) || depositNaira > 2_147_483_647)
      throw new Error("The packing crate deposit is too large.");
    return {crateTypeId, pocketCount, quantity, depositPerCrate};
  }).sort((a, b) => a.crateTypeId.localeCompare(b.crateTypeId));
  return {businessId: context.businessId, customerId: context.customerId,
    requestId: context.requestId, items, depositNaira};
}
