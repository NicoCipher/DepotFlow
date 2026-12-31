import { isUuid } from "./ids.ts";
import { planCheckoutExtraEmpties, prepareCheckoutExtraEmptyInput } from "./checkout-extra-empties.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";
import type { SaleCatalog, SaleDraft } from "./sale-builder.ts";

export type CheckoutExtraEmptyKind = "crate" | "bottle";
export type CheckoutExtraEmptyDisposition = "hold" | "unallocated" | "older_debt";

export type CheckoutExtraEmptyDecision = {
  kind: CheckoutExtraEmptyKind;
  type: string;
  quantity: number;
  disposition: CheckoutExtraEmptyDisposition;
  expectedOutstanding?: number;
};

/** Match the existing extra-returns writer boundary before Review or Save.
 * An explicit outgoing choice (including a damaged restored marker) must not
 * be silently discarded. This does not change or authorize either writer. */
export function checkoutExtraEmptiesCombinationIssue(
  draft: Pick<SaleDraft, "extraEmpties" | "bareCrates" | "issuedCrate" | "depositAgreement">,
): { message: string; target: "sale-bare-crates" | "sale-issued-extra-crate" | "payment-review-help" } | null {
  if (!(draft.extraEmpties?.length)) return null;
  if (draft.depositAgreement !== undefined) {
    return {message:"This deposit agreement and earlier empty returns can’t be saved together yet. Keep both choices until they are reviewed.",target:"payment-review-help"};
  }
  if (draft.bareCrates === undefined && draft.issuedCrate === undefined) return null;
  return {
    message: "Outgoing carry crates and extra or earlier empty returns can’t be saved together yet. Check both choices before continuing.",
    target: draft.issuedCrate !== undefined ? "sale-issued-extra-crate" : "sale-bare-crates",
  };
}

export type CheckoutExtraEmptyBalance = {
  depotId: string;
  customerId: string;
  kind: CheckoutExtraEmptyKind;
  type: string;
  outstanding: number;
  reserved: number;
};

export type CheckoutExtraEmptyReceiptLine = {
  kind: CheckoutExtraEmptyKind;
  type: string;
  disposition: CheckoutExtraEmptyDisposition;
  quantity: number;
  previousOwed?: number;
  remainingBeforeSale?: number;
};

const MAX_ITEMS = 100;
const MAX_QTY = 999999999;

function exactUuid(value: unknown): value is string {
  return typeof value === "string" && value === value.toLowerCase() && isUuid(value);
}

function validBottleType(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 128 &&
    value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
}

function validPhysicalType(kind: CheckoutExtraEmptyKind, value: unknown): value is string {
  return kind === "crate" ? exactUuid(value) : validBottleType(value);
}

function validPositiveInt(value: unknown, max = MAX_QTY): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;
}

function pieceKey(kind: CheckoutExtraEmptyKind, type: string): string {
  return JSON.stringify([kind, type]);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortDecisions(items: CheckoutExtraEmptyDecision[]): CheckoutExtraEmptyDecision[] {
  return [...items].sort((a, b) =>
    compareText(a.kind, b.kind) ||
    compareText(a.type, b.type) ||
    compareText(a.disposition, b.disposition),
  );
}

/** Fail-closed parser for extra-empty decisions persisted in a sale draft.
 * Returns undefined when absent, null when damaged/invalid. */
export function readDraftExtraEmpties(value: unknown): CheckoutExtraEmptyDecision[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null;
  if (value.length === 0) return [];
  const seen = new Set<string>();
  const parsed: CheckoutExtraEmptyDecision[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const item = row as Record<string, unknown>;
    const kind = item.kind;
    const type = item.type;
    const disposition = item.disposition;
    const quantity = item.quantity;
    if ((kind !== "crate" && kind !== "bottle") ||
        !validPhysicalType(kind, type) ||
        (disposition !== "hold" && disposition !== "unallocated" && disposition !== "older_debt") ||
        !validPositiveInt(quantity)) {
      return null;
    }
    const opKey = JSON.stringify([disposition, kind, type]);
    if (seen.has(opKey)) return null;
    seen.add(opKey);
    if (disposition === "older_debt") {
      const expected = item.expectedOutstanding;
      if (!validPositiveInt(expected, 2147483647) || quantity > expected) return null;
      parsed.push({ kind, type, quantity, disposition, expectedOutstanding: expected });
    } else {
      if (item.expectedOutstanding !== undefined) return null;
      parsed.push({ kind, type, quantity, disposition });
    }
  }
  return sortDecisions(parsed);
}

export function eligibleOlderCreditUnits(balance: Pick<CheckoutExtraEmptyBalance, "outstanding" | "reserved">): number {
  if (!Number.isInteger(balance.outstanding) || !Number.isInteger(balance.reserved)) return 0;
  if (balance.outstanding <= 0 || balance.reserved < 0 || balance.reserved > balance.outstanding) return 0;
  return balance.outstanding - balance.reserved;
}

/** Strictly parses the preview_checkout_older_empty_balances RPC response. */
export function parseCheckoutExtraEmptyPreview(
  data: unknown,
  depotId: string,
  customerId: string,
): CheckoutExtraEmptyBalance[] | null {
  if (!exactUuid(depotId) || !exactUuid(customerId)) return null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (record.depotId !== depotId || record.customerId !== customerId || !Array.isArray(record.balances)) {
    return null;
  }
  if (record.balances.length > MAX_ITEMS) return null;
  const seen = new Set<string>();
  const balances: CheckoutExtraEmptyBalance[] = [];
  for (const row of record.balances) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const item = row as Record<string, unknown>;
    const kind = item.kind;
    const type = item.type;
    const outstanding = item.outstanding;
    const reserved = item.reserved;
    if (item.depotId !== depotId || item.customerId !== customerId ||
        (kind !== "crate" && kind !== "bottle") ||
        !validPhysicalType(kind, type) ||
        !validPositiveInt(outstanding, 2147483647) ||
        typeof reserved !== "number" || !Number.isInteger(reserved) ||
        reserved < 0 || reserved > outstanding) {
      return null;
    }
    const key = pieceKey(kind, type);
    if (seen.has(key)) return null;
    seen.add(key);
    balances.push({ depotId, customerId, kind, type, outstanding, reserved });
  }
  return balances;
}

export function balanceKey(kind: CheckoutExtraEmptyKind, type: string): string {
  return pieceKey(kind, type);
}

/** Subtract valid draft extra-empty decisions from the ordinary matcher's
 * unmatched counts. Returns null when decisions are damaged or exceed what
 * was physically unmatched so stale choices never silently pass. */
export function remainingUnmatchedAfterExtraEmpties(
  match: Pick<EmptiesMatchResult, "unmatchedCrates" | "unmatchedBottles">,
  decisions: readonly CheckoutExtraEmptyDecision[] | null | undefined,
): { unmatchedCrates: Record<string, number>; unmatchedBottles: Record<string, number>; valid: boolean } {
  const crates: Record<string, number> = {};
  const bottles: Record<string, number> = {};
  for (const [type, qty] of Object.entries(match.unmatchedCrates)) {
    if (qty > 0) crates[type] = qty;
  }
  for (const [type, qty] of Object.entries(match.unmatchedBottles)) {
    if (qty > 0) bottles[type] = qty;
  }
  if (decisions === undefined || (Array.isArray(decisions) && decisions.length === 0)) {
    return { unmatchedCrates: crates, unmatchedBottles: bottles, valid: true };
  }
  if (decisions === null) {
    return { unmatchedCrates: crates, unmatchedBottles: bottles, valid: false };
  }
  const seen = new Set<string>();
  for (const d of decisions) {
    const opKey = JSON.stringify([d.disposition, d.kind, d.type]);
    if (seen.has(opKey)) {
      return { unmatchedCrates: crates, unmatchedBottles: bottles, valid: false };
    }
    seen.add(opKey);
    const bucket = d.kind === "crate" ? crates : bottles;
    const avail = bucket[d.type] ?? 0;
    if (!validPositiveInt(d.quantity) || d.quantity > avail) {
      return { unmatchedCrates: crates, unmatchedBottles: bottles, valid: false };
    }
    const left = avail - d.quantity;
    if (left === 0) delete bucket[d.type];
    else bucket[d.type] = left;
  }
  return { unmatchedCrates: crates, unmatchedBottles: bottles, valid: true };
}

export function hasUnresolvedExtraEmpties(
  match: Pick<EmptiesMatchResult, "unmatchedCrates" | "unmatchedBottles">,
  decisions: readonly CheckoutExtraEmptyDecision[] | null | undefined,
): boolean {
  const remaining = remainingUnmatchedAfterExtraEmpties(match, decisions);
  return !remaining.valid ||
    Object.values(remaining.unmatchedCrates).some(q => q > 0) ||
    Object.values(remaining.unmatchedBottles).some(q => q > 0);
}

/** Convert draft decisions into the exact shape accepted by #404's planner. */
export function toPlannerDecisions(decisions: readonly CheckoutExtraEmptyDecision[]) {
  return decisions.map(d =>
    d.disposition === "older_debt"
      ? { kind: d.kind, type: d.type, quantity: d.quantity, disposition: "older_debt" as const, expectedOutstanding: d.expectedOutstanding! }
      : { kind: d.kind, type: d.type, quantity: d.quantity, disposition: d.disposition },
  );
}

export function prepareReviewedExtraEmptiesPayload(
  scope: { depotId: string; customerId: string },
  draft: SaleDraft,
  catalog: SaleCatalog,
  balances: readonly CheckoutExtraEmptyBalance[],
) {
  const decisions = draft.extraEmpties;
  if (!decisions || decisions.length === 0) {
    throw new Error("Choose how to handle the extra empty crates or bottles.");
  }
  return prepareCheckoutExtraEmptyInput(
    scope,
    draft,
    catalog,
    toPlannerDecisions(decisions),
    balances,
  );
}

export function validateDraftExtraEmptiesAgainstBalances(
  scope: { depotId: string; customerId: string },
  match: Pick<EmptiesMatchResult, "unmatchedCrates" | "unmatchedBottles">,
  decisions: readonly CheckoutExtraEmptyDecision[],
  balances: readonly CheckoutExtraEmptyBalance[],
): { ok: true } | { ok: false; message: string } {
  try {
    planCheckoutExtraEmpties(scope, match, toPlannerDecisions(decisions), balances);
    return { ok: true };
  } catch (cause) {
    return {
      ok: false,
      message: cause instanceof Error ? cause.message : "Check the extra empty crates and bottles.",
    };
  }
}

export function parseCheckoutExtraEmptyReceipt(value: unknown): CheckoutExtraEmptyReceiptLine[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) return null;
  const seen = new Set<string>();
  const lines: CheckoutExtraEmptyReceiptLine[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const item = row as Record<string, unknown>;
    const kind = item.kind;
    const type = item.type;
    const disposition = item.disposition;
    const quantity = item.quantity;
    if ((kind !== "crate" && kind !== "bottle") ||
        !validPhysicalType(kind, type) ||
        (disposition !== "hold" && disposition !== "unallocated" && disposition !== "older_debt") ||
        !validPositiveInt(quantity)) {
      return null;
    }
    const opKey = JSON.stringify([kind, type, disposition]);
    if (seen.has(opKey)) return null;
    seen.add(opKey);
    if (disposition === "older_debt") {
      const previousOwed = item.previousOwed;
      const remainingBeforeSale = item.remainingBeforeSale;
      if (!validPositiveInt(previousOwed, 2147483647) ||
          typeof remainingBeforeSale !== "number" || !Number.isInteger(remainingBeforeSale) ||
          remainingBeforeSale < 0 ||
          previousOwed < quantity ||
          remainingBeforeSale !== previousOwed - quantity) {
        return null;
      }
      lines.push({ kind, type, disposition, quantity, previousOwed, remainingBeforeSale });
    } else {
      if (item.previousOwed !== undefined || item.remainingBeforeSale !== undefined) return null;
      lines.push({ kind, type, disposition, quantity });
    }
  }
  return lines;
}

export function extraEmptiesReceiptMatchesExpected(
  expected: ReturnType<typeof prepareCheckoutExtraEmptyInput>,
  observed: readonly CheckoutExtraEmptyReceiptLine[],
): boolean {
  const expectedKey = [
    ...expected.held.map(row => JSON.stringify([row.kind, row.type, row.disposition, row.quantity, null])),
    ...expected.credits.map(row => JSON.stringify([row.kind, row.type, "older_debt", row.quantity, row.expectedOutstanding])),
  ].sort();
  const observedKey = observed.map(row =>
    JSON.stringify([row.kind, row.type, row.disposition, row.quantity, row.disposition === "older_debt" ? row.previousOwed ?? null : null]),
  ).sort();
  if (expectedKey.length !== observedKey.length) return false;
  return expectedKey.every((item, i) => item === observedKey[i]);
}

/** Build the complete expected extra-empty receipt from a draft, combining
 * explicit draft.extraEmpties decisions with any "hold" decisions recorded in
 * draft.emptiesV2.decisions (merging duplicate (kind, type, "hold") counts). */
export function expectedExtraEmptyReceiptFromDraft(
  draft: Pick<SaleDraft, "extraEmpties" | "emptiesV2">,
): CheckoutExtraEmptyReceiptLine[] | null {
  const parsedExtras = readDraftExtraEmpties(draft.extraEmpties);
  if (parsedExtras === null) return null;
  const rows: CheckoutExtraEmptyReceiptLine[] = (parsedExtras ?? []).map(row =>
    row.disposition === "older_debt"
      ? {
          kind: row.kind,
          type: row.type,
          disposition: "older_debt",
          quantity: row.quantity,
          previousOwed: row.expectedOutstanding,
          remainingBeforeSale: row.expectedOutstanding! - row.quantity,
        }
      : {
          kind: row.kind,
          type: row.type,
          disposition: row.disposition,
          quantity: row.quantity,
        },
  );
  const v2Decisions = draft.emptiesV2?.decisions;
  if (v2Decisions !== undefined) {
    if (!Array.isArray(v2Decisions)) return null;
    for (const choice of v2Decisions) {
      if (!choice || choice.decision !== "hold") continue;
      if ((choice.kind !== "crate" && choice.kind !== "bottle") ||
          !validPhysicalType(choice.kind, choice.returnedType) ||
          typeof choice.quantity !== "string" ||
          !/^[1-9][0-9]{0,8}$/.test(choice.quantity)) {
        return null;
      }
      const quantity = Number(choice.quantity);
      if (!validPositiveInt(quantity)) return null;
      const existing = rows.find(
        item => item.disposition === "hold" && item.kind === choice.kind && item.type === choice.returnedType,
      );
      if (existing) {
        if (existing.quantity + quantity > MAX_QTY) return null;
        existing.quantity += quantity;
      } else {
        rows.push({ kind: choice.kind, type: choice.returnedType, disposition: "hold", quantity });
      }
    }
  }
  if (rows.length === 0 || rows.length > MAX_ITEMS) return null;
  return rows.sort((a, b) =>
    compareText(a.kind, b.kind) ||
    compareText(a.type, b.type) ||
    compareText(a.disposition, b.disposition),
  );
}

/** Strict 1-to-1 match between the complete expected draft extra empties
 * (including held empties from emptiesV2.decisions) and a recovered receipt. */
export function extraEmptyReceiptMatchesDraft(
  draft: Pick<SaleDraft, "extraEmpties" | "emptiesV2">,
  observed: readonly CheckoutExtraEmptyReceiptLine[],
): boolean {
  const expected = expectedExtraEmptyReceiptFromDraft(draft);
  if (!expected || expected.length !== observed.length) return false;
  const expectedKey = expected.map(row =>
    JSON.stringify([row.kind, row.type, row.disposition, row.quantity, row.disposition === "older_debt" ? row.previousOwed ?? null : null]),
  ).sort();
  const observedKey = observed.map(row =>
    JSON.stringify([row.kind, row.type, row.disposition, row.quantity, row.disposition === "older_debt" ? row.previousOwed ?? null : null]),
  ).sort();
  return expectedKey.every((item, i) => item === observedKey[i]);
}

export function formatExtraEmptyDecision(
  decision: CheckoutExtraEmptyDecision,
  crateNames: Map<string, string>,
): string {
  const label = decision.kind === "crate" ? (crateNames.get(decision.type) ?? decision.type) : decision.type;
  const unit = decision.kind === "crate"
    ? (decision.quantity === 1 ? "empty crate" : "empty crates")
    : (decision.quantity === 1 ? "empty bottle" : "empty bottles");
  if (decision.disposition === "older_debt") {
    return `${decision.quantity} ${label} ${unit} → applied to earlier debt`;
  }
  if (decision.disposition === "unallocated") {
    return `${decision.quantity} ${label} ${unit} → kept separately (not added to stock)`;
  }
  return `${decision.quantity} ${label} ${unit} → held separately (not added to stock)`;
}

/** Upsert a decision for a single physical type + disposition, keeping unrelated
 * decisions intact and combining quantities for the exact same disposition. */
export function replaceExtraEmptyDecisionsForPiece(
  current: readonly CheckoutExtraEmptyDecision[] | null | undefined,
  kind: CheckoutExtraEmptyKind,
  type: string,
  nextForPiece: readonly CheckoutExtraEmptyDecision[],
): CheckoutExtraEmptyDecision[] {
  const kept = (current ?? []).filter(item => !(item.kind === kind && item.type === type));
  return sortDecisions([...kept, ...nextForPiece]);
}
