import { isUuid } from "./ids.ts";
import { actualSaleEmpties, matchSaleEmpties, type EmptiesMatchResult } from "./sale-empties.ts";
import type { SaleCatalog, SaleDraft } from "./sale-builder.ts";

type Scope = { depotId: string; customerId: string };
type Identity = { kind: "crate" | "bottle"; type: string };
type Piece = Identity & { quantity: number };
type Debt = Scope & Identity & { outstanding: number; reserved: number };
type Decision = Piece & (
  | { disposition: "hold" | "unallocated" }
  | { disposition: "older_debt"; expectedOutstanding: number }
);
type Assigned = Decision & Scope;

function exactUuid(value: string): boolean {
  return typeof value === "string" && value === value.toLowerCase() && isUuid(value);
}

function key({ kind, type }: Identity): string {
  if (
    (kind !== "crate" && kind !== "bottle") || typeof type !== "string" ||
    (kind === "crate" ? !exactUuid(type) : !type || type.length > 128 || type.trim() !== type || /[\x00-\x1f\x7f]/.test(type))
  ) throw new Error("Use the exact physical empty type.");
  return JSON.stringify([kind, type]);
}

function validQty(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 2147483647;
}

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Read-only plan for extras left after the ordinary current-sale matcher.
 * Held/unallocated pieces are kept separately, never counted as usable stock.
 * The future writer must re-check the plan under the same sale transaction. */
export function planCheckoutExtraEmpties(
  scope: Scope,
  unmatched: Pick<EmptiesMatchResult, "unmatchedCrates" | "unmatchedBottles">,
  decisions: readonly Decision[],
  earlierDebts: readonly Debt[],
): { quarantined: Assigned[]; olderCredits: Assigned[] } {
  if (!exactUuid(scope.depotId) || !exactUuid(scope.customerId))
    throw new Error("Choose a saved customer in this depot.");
  if (decisions.length > 100 || earlierDebts.length > 100)
    throw new Error("Review a smaller group of empties.");
  const remaining = new Map<string, number>();
  const crates = Object.entries(unmatched.unmatchedCrates), bottles = Object.entries(unmatched.unmatchedBottles);
  if (crates.length + bottles.length > 100) throw new Error("Review a smaller group of empties.");
  for (const [kind, entries] of [["crate", crates], ["bottle", bottles]] as const) {
    for (const [type, quantity] of entries) {
      if (quantity === 0) continue;
      if (!validQty(quantity)) throw new Error("Check the number of returned empties.");
      remaining.set(key({ kind, type }), quantity);
    }
  }
  // These are pre-sale balance buckets, not individual past sale debts.
  const byType = new Map<string, Debt>();
  for (const debt of earlierDebts) {
    if (debt.depotId !== scope.depotId || debt.customerId !== scope.customerId ||
        !validQty(debt.outstanding) || !Number.isInteger(debt.reserved) ||
        debt.reserved < 0 || debt.reserved > debt.outstanding)
      throw new Error("Earlier empties owed could not be confirmed.");
    const piece = key(debt);
    if (byType.has(piece)) throw new Error("Earlier empties owed could not be confirmed.");
    byType.set(piece, debt);
  }

  const quarantined: Assigned[] = [];
  const olderCredits: Assigned[] = [];
  const used = new Set<string>();
  for (const decision of decisions) {
    const piece = key(decision);
    const available = remaining.get(piece) ?? 0;
    if (!validQty(decision.quantity) || decision.quantity > available)
      throw new Error("A returned empty was counted twice or is missing.");
    const fields = { depotId: scope.depotId, customerId: scope.customerId,
      kind: decision.kind, type: decision.type, quantity: decision.quantity };
    let operation: string;
    if (decision.disposition === "older_debt") {
      const debt = byType.get(piece);
      if (!debt || debt.outstanding !== decision.expectedOutstanding ||
          decision.quantity > debt.outstanding)
        throw new Error("Earlier empties owed changed or use a different physical type.");
      if (decision.quantity > debt.outstanding - debt.reserved)
        throw new Error("Check the original deposit receipt for these empties.");
      olderCredits.push({ ...fields, disposition: "older_debt",
        expectedOutstanding: debt.outstanding });
      operation = JSON.stringify(["older_debt", piece]);
    } else if (decision.disposition === "hold" || decision.disposition === "unallocated") {
      if (decision.quantity > 999999999) throw new Error("Check the number of held empties.");
      quarantined.push({ ...fields, disposition: decision.disposition });
      operation = JSON.stringify([decision.disposition, piece]);
    } else {
      throw new Error("Choose how to record each returned empty.");
    }
    if (used.has(operation)) throw new Error("Combine duplicate empty-return decisions.");
    used.add(operation);
    remaining.set(piece, available - decision.quantity);
  }
  if ([...remaining.values()].some(n => n !== 0))
    throw new Error("Choose how to record each returned empty.");

  quarantined.sort((a, b) => compare(key(a), key(b)) || compare(a.disposition, b.disposition));
  olderCredits.sort((a, b) => compare(key(a), key(b)));
  return { quarantined, olderCredits };
}

type PhysicalReturns = {
  crates: readonly { crateTypeId: string; quantity: number }[];
  bottles: readonly { bottleType: string; quantity: number }[];
};

/** Conserve each physical type exactly across today's sale, held returns and
 * earlier credits. The future transaction passes only currentReturns to the
 * ordinary sale writer, not the owner's original unpartitioned counts. */
export function partitionCheckoutExtraEmpties(
  scope: Scope,
  physical: PhysicalReturns,
  unmatched: Pick<EmptiesMatchResult, "unmatchedCrates" | "unmatchedBottles">,
  decisions: readonly Decision[],
  earlierDebts: readonly Debt[],
  existingChoices: EmptiesMatchResult["decisions"] = [],
) {
  const extra = planCheckoutExtraEmpties(scope, unmatched, decisions, earlierDebts);
  // The matcher removes both Accept and Hold choices from unmatched counts.
  // Only accepted replacements may stay in the ordinary stock return.
  // Validate the new decisions first so the same piece cannot be credited twice.
  for (const choice of existingChoices) {
    if (choice.decision !== "hold") continue;
    const piece = { kind: choice.kind, type: choice.returnedType };
    const quantity = Number(choice.quantity);
    const id = key(piece);
    const held = extra.quarantined.find(item => item.disposition === "hold" && key(item) === id);
    if (!validQty(quantity) || quantity + (held?.quantity ?? 0) > 999999999)
      throw new Error("Check the number of held empties.");
    if (held) held.quantity += quantity;
    else extra.quarantined.push({ ...scope, ...piece, disposition: "hold", quantity });
  }
  if (extra.quarantined.length + extra.olderCredits.length > 100)
    throw new Error("Review a smaller group of empties.");
  extra.quarantined.sort((a, b) => compare(key(a), key(b)) || compare(a.disposition, b.disposition));
  const remaining = new Map<string, Piece>();
  function put(piece: Piece) {
    const id = key(piece);
    if (!validQty(piece.quantity) || remaining.has(id))
      throw new Error("Check the physical return counts.");
    remaining.set(id, piece);
  }
  for (const { crateTypeId, quantity } of physical.crates)
    put({ kind: "crate", type: crateTypeId, quantity });
  for (const { bottleType, quantity } of physical.bottles)
    put({ kind: "bottle", type: bottleType, quantity });
  for (const piece of [...extra.quarantined, ...extra.olderCredits]) {
    const id = key(piece), counted = remaining.get(id);
    if (!counted || counted.quantity < piece.quantity)
      throw new Error("Extra empties exceed the physical returns.");
    remaining.set(id, { ...counted, quantity: counted.quantity - piece.quantity });
  }
  const crates: { crateTypeId: string; quantity: number }[] = [];
  const bottles: { bottleType: string; quantity: number }[] = [];
  for (const p of [...remaining.values()].sort((a, b) => compare(key(a), key(b)))) {
    if (p.quantity === 0) continue;
    if (p.kind === "crate") crates.push({ crateTypeId: p.type, quantity: p.quantity });
    else bottles.push({ bottleType: p.type, quantity: p.quantity });
  }
  return { ...extra, currentReturns: { crates, bottles } };
}

/** Build the request from the same freshly matched data as ordinary checkout.
 * Consumers must bind this canonical payload to the immutable sale request;
 * changing any physical type, quantity or reviewed balance is not a retry. */
export function prepareCheckoutExtraEmptyInput(
  scope: Scope,
  draft: SaleDraft,
  catalogue: SaleCatalog,
  decisions: readonly Decision[],
  earlierDebts: readonly Debt[],
) {
  if (draft.customerId !== scope.customerId)
    throw new Error("The customer changed; review the empty returns again.");
  const match = matchSaleEmpties(draft, catalogue);
  const actual = actualSaleEmpties(draft, catalogue);
  const plan = partitionCheckoutExtraEmpties(scope, actual, match, decisions, earlierDebts, match.decisions);
  return {
    currentReturns: plan.currentReturns,
    held: plan.quarantined.map(({ kind, type, quantity, disposition }) => ({
      kind, type, quantity, disposition,
    })),
    credits: plan.olderCredits.flatMap(row => row.disposition === "older_debt" ? [{
      kind: row.kind, type: row.type, quantity: row.quantity,
      expectedOutstanding: row.expectedOutstanding,
    }] : []),
  };
}
