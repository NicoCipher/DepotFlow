import { isUuid } from "./ids.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";

type Scope = { depotId: string; customerId: string };
type Identity = { kind: "crate" | "bottle"; type: string };
type Piece = Identity & { quantity: number };
type Debt = Scope & Identity & { debtId: string; outstanding: number };
type Decision = Piece & (
  | { disposition: "hold" | "unallocated" }
  | { disposition: "older_debt"; debtId: string; expectedOutstanding: number }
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
  const byDebt = new Map<string, Debt>();
  for (const debt of earlierDebts) {
    if (debt.depotId !== scope.depotId || debt.customerId !== scope.customerId ||
        !exactUuid(debt.debtId) || !validQty(debt.outstanding) || byDebt.has(debt.debtId))
      throw new Error("Earlier empties owed could not be confirmed.");
    key(debt);
    byDebt.set(debt.debtId, debt);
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
      const debt = byDebt.get(decision.debtId);
      if (!debt || key(debt) !== piece || debt.outstanding !== decision.expectedOutstanding ||
          decision.quantity > debt.outstanding)
        throw new Error("Earlier empties owed changed or use a different physical type.");
      olderCredits.push({ ...fields, disposition: "older_debt", debtId: debt.debtId,
        expectedOutstanding: debt.outstanding });
      operation = JSON.stringify(["older_debt", debt.debtId]);
    } else if (decision.disposition === "hold" || decision.disposition === "unallocated") {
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
  olderCredits.sort((a, b) => compare(a.disposition === "older_debt" ? a.debtId : "",
    b.disposition === "older_debt" ? b.debtId : ""));
  return { quarantined, olderCredits };
}
