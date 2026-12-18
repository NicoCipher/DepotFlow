import type {
  DraftLine,
  SaleCatalog,
  SaleDraft,
  SaleProduct,
} from "./sale-builder.ts";
import { saleProductSetupIssue } from "./sale-builder.ts";
import { parseWholeNumberInput } from "./sale-input.ts";

export type EmptiesV2State = {
  decisions?: SaleDraft["emptiesV2"]["decisions"];
  mode: "exact" | "actual";
  confirmedAllReturned?: string | null;
  nothingReturned?: true;
  cratesTaken: Record<string, string>;
  returnedCrates: Record<string, string>;
  returnedBottles: Record<string, string>;
};

export const emptyEmptiesV2: EmptiesV2State = {
  mode: "exact",
  confirmedAllReturned: null,
  cratesTaken: {},
  returnedCrates: {},
  returnedBottles: {},
};

export type EmptiesLineResult = {
  productId: string;
  crateTypeId: string;
  bottleType: string | null;
  cratesOut: number;
  bottlesOut: number;
  cratesSettled: number;
  bottlesSettled: number;
  cratesOwed: number;
  bottlesOwed: number;
};

export type EmptiesSwap = {
  owedCrateTypeId: string;
  returnedCrateTypeId: string;
  quantity: number;
};

export type EmptiesMatchResult = {
  decisions: NonNullable<EmptiesV2State["decisions"]>;
  lines: EmptiesLineResult[];
  swaps: EmptiesSwap[];
  unmatchedCrates: Record<string, number>;
  unmatchedBottles: Record<string, number>;
  hasShortage: boolean;
};

/**
 * The confirmation belongs to the precise customer, sale quantities and
 * physical empty obligations the operator checked. A changed sale or catalog
 * makes an earlier confirmation invalid without an extra reset mechanism.
 */
export function allReturnedConfirmationKey(draft: SaleDraft, result: EmptiesMatchResult): string {
  return JSON.stringify({
    customerId: draft.customerId,
    // Keep the original checkout's stored key shape, independent of
    // property order when a server action reconstructs the quantity.
    lines: draft.lines.map(({ productId, quantity: { crates, fraction, eighths, bottles } }) => ({
      productId,
      quantity: { crates, fraction, ...(eighths ? { eighths } : {}), bottles },
    })),
    expected: result.lines.map((line) => ({
      productId: line.productId,
      crateTypeId: line.crateTypeId,
      bottleType: line.bottleType,
      cratesOut: line.cratesOut,
      bottlesOut: line.bottlesOut,
    })),
  });
}

/**
 * One-tap actual return entry when no empty bottles came in. Never interpret
 * this as "no empty crates": retain crates the operator already counted, or
 * prefill their expected quantities using the existing guided-counting rule.
 * Only the expected bottle types receive an explicit zero, and stale
 * decisions for wrong returned bottles are discarded.
 */
export function noBottlesReturnedState(
  state: EmptiesV2State,
  expected: EmptiesMatchResult,
): EmptiesV2State {
  const returnedCrates = state.mode === "actual" ? { ...state.returnedCrates } : {};
  if (state.mode !== "actual") {
    for (const line of expected.lines) {
      if (line.cratesOut > 0) {
        returnedCrates[line.crateTypeId] = String(
          Number(returnedCrates[line.crateTypeId] ?? "0") + line.cratesOut,
        );
      }
    }
  }

  const returnedBottles: Record<string, string> = {};
  for (const line of expected.lines) {
    if (line.bottlesOut > 0 && line.bottleType) returnedBottles[line.bottleType] = "0";
  }
  return {
    ...state,
    mode: "actual",
    confirmedAllReturned: null,
    decisions: state.mode === "actual"
      ? (state.decisions ?? []).filter(choice => choice.kind === "crate")
      : [],
    returnedCrates,
    returnedBottles,
  };
}

/** Nothing came back; what physically left the depot stays unchanged. */
export function nothingReturnedState(state: EmptiesV2State): EmptiesV2State {
  return {
    ...state,
    mode: "actual",
    nothingReturned: true,
    confirmedAllReturned: null,
    returnedCrates: {},
    returnedBottles: {},
    decisions: [],
  };
}

export function hasNoExpectedSaleEmpties(result: EmptiesMatchResult): boolean {
  return result.lines.every((line) => line.cratesOut === 0 && line.bottlesOut === 0);
}

/** One loose-bottle line: confirmation can take the owner straight to Payment.
 * Larger, mixed or fractional sales retain the normal guided empty-returns step.
 */
export function isQuickRetailEmptiesSale(draft: SaleDraft): boolean {
  if (draft.lines.length !== 1) return false;
  const quantity = draft.lines[0].quantity;
  return quantity.crates === 0 && quantity.fraction === 0 && !quantity.eighths &&
    Number.isSafeInteger(quantity.bottles) && quantity.bottles > 0 && quantity.bottles <= 6;
}

export function hasConfirmedAllReturned(draft: SaleDraft, result: EmptiesMatchResult): boolean {
  return draft.emptiesV2?.mode === "exact" &&
    (hasNoExpectedSaleEmpties(result) ||
      draft.emptiesV2.confirmedAllReturned === allReturnedConfirmationKey(draft, result));
}

export function assertAllReturnedConfirmed(draft: SaleDraft, result: EmptiesMatchResult): void {
  if (draft.emptiesV2?.mode === "exact" && !hasConfirmedAllReturned(draft, result))
    throw new Error("Confirm the empty crates and empty bottles returned before saving this sale.");
}

/**
 * Save an exact-mode confirmation whenever the operator advances to payment,
 * including when changing physical crates taken leaves nothing to return.
 * Otherwise restoring an unfinished sale could falsely reopen Empties.
 * Server-side saving still rechecks this key against the fresh catalog.
 */
export function paymentStepAfterEmpties(draft: SaleDraft, result: EmptiesMatchResult): Partial<SaleDraft> {
  if (draft.emptiesV2.mode !== "exact") return { step: "payment" };
  assertAllReturnedConfirmed(draft, result);
  return {
    step: "payment",
    emptiesV2: {
      ...draft.emptiesV2,
      confirmedAllReturned: allReturnedConfirmationKey(draft, result),
    },
  };
}

/**
 * Suggest a one-tap decision only when exactly one owed bottle type and one
 * different physical type remain unmatched. Never guess across customers or
 * multiple outstanding drinks.
 */
export function simpleBottleReturnChoice(result: EmptiesMatchResult) {
  if (result.decisions.length || Object.values(result.unmatchedCrates).some((n) => n > 0))
    return null;
  const owed = result.lines.filter((line) => line.bottlesOwed > 0);
  if (owed.length !== 1) return null;
  const line = owed[0];
  if (!line.bottleType || line.cratesOwed > 0) return null;
  const other = Object.entries(result.unmatchedBottles).filter(([, n]) => n > 0);
  if (other.length !== 1) return null;
  const [returnedType, quantity] = other[0];
  if (quantity > line.bottlesOwed || returnedType === line.bottleType) return null;
  return { productId: line.productId, expectedType: line.bottleType, returnedType, quantity };
}

export function hasUnmatchedSaleEmpties(result: EmptiesMatchResult) {
  return Object.values(result.unmatchedCrates).some(quantity => quantity > 0) || Object.values(result.unmatchedBottles).some(quantity => quantity > 0);
}

/**
 * Physically returned extras cannot be attached to an obligation from this sale
 * when no such obligation exists. Explicitly remove only the unmatched portion
 * from this sale's physical-return counts; the operator must record it separately.
 * Matched exact returns, assigned replacement decisions, and current debt stay
 * unchanged. Never silently discard an extra on a change of step.
 */
export function leaveUnrelatedEmptiesOutOfSale(
  draft: SaleDraft,
  result: EmptiesMatchResult,
  kind: "crate" | "bottle",
  returnedType: string,
): EmptiesV2State {
  const state = draft.emptiesV2;
  if (state.mode !== "actual") throw new Error("Check the returned empties.");
  const isCrate = kind === "crate";
  const unmatched = isCrate ? result.unmatchedCrates : result.unmatchedBottles;
  const count = unmatched[returnedType] ?? 0;
  if (!Number.isSafeInteger(count) || count <= 0)
    throw new Error("There are no extra empties of this type to separate.");
  const existing = isCrate ? state.returnedCrates : state.returnedBottles;
  const raw = existing[returnedType];
  const parsed = parseWholeNumberInput(raw ?? "");
  if (!parsed.ok || parsed.value < count)
    throw new Error("Check the returned empties count.");
  const nextCounts = { ...existing, [returnedType]: String(parsed.value - count) };
  return {
    ...state,
    ...(isCrate ? { returnedCrates: nextCounts } : { returnedBottles: nextCounts }),
  };
}

export function assertSaleEmptiesResolved(result: EmptiesMatchResult) {
  if (hasUnmatchedSaleEmpties(result)) throw new Error("Choose Accept or Hold for the different empties before saving.");
}

export function missingEmptiesMessage(
  line: Pick<EmptiesLineResult, "cratesOwed" | "bottlesOwed">,
  drinkName: string,
): string {
  const parts = [
    line.cratesOwed
      ? `${line.cratesOwed} ${line.cratesOwed === 1 ? "empty crate" : "empty crates"}`
      : "",
    line.bottlesOwed
      ? `${line.bottlesOwed} ${line.bottlesOwed === 1 ? "empty bottle" : "empty bottles"}`
      : "",
  ].filter(Boolean);
  return parts.length
    ? `${drinkName}: ${parts.join(" · ")} still owed after this sale.`
    : `${drinkName}: Empties are complete.`;
}

export type DepositSetupIssue = {
  key: string;
  message: string;
};

export function depositSetupIssues(
  result: EmptiesMatchResult,
  catalog: SaleCatalog,
): DepositSetupIssue[] {
  const issues = new Map<string, string>();
  const crateRates = new Map(
    (catalog.crateDepositPrices ?? []).map((rate) => [rate.pocket_count, rate]),
  );
  let bottleRateNeeded = false;

  for (const line of result.lines) {
    if (!line.cratesOwed && !line.bottlesOwed) continue;
    const pocket = cratePocket(catalog, line.crateTypeId);

    if (!line.cratesOwed || !pocket) {
      if (line.bottlesOwed > 0) bottleRateNeeded = true;
      continue;
    }

    const completeMissing = Math.min(
      line.cratesOwed,
      Math.floor(line.bottlesOwed / pocket),
    );
    const crateOnlyMissing = line.cratesOwed - completeMissing;
    const looseBottleMissing = line.bottlesOwed - completeMissing * pocket;
    const rate = crateRates.get(pocket);

    if (completeMissing > 0 && !rate) {
      const key = `complete:${pocket}`;
      issues.set(
        key,
        `Deposit price for a complete ${pocket}-pocket empty-crate set has not been set.`,
      );
    }

    if (crateOnlyMissing > 0 && !rate?.crate_only_amount) {
      const key = `crate-only:${pocket}`;
      issues.set(
        key,
        `Deposit price for an empty ${pocket}-pocket crate has not been set.`,
      );
    }

    if (looseBottleMissing > 0) bottleRateNeeded = true;
  }

  if (bottleRateNeeded && catalog.bottleDepositPrice == null)
    issues.set("bottle", "Deposit price per empty bottle has not been set.");

  return [...issues].map(([key, message]) => ({ key, message }));
}

export type CrateReturnIssue = {
  returnedCrateTypeId: string;
  quantity: number;
  owedCrateTypeId: string | null;
  reason: "not_allowed" | "incomplete_allowed_swap" | "unmatched";
  matchingBottlesReturned?: number;
  matchingBottlesNeeded?: number;
};

function whole(raw: string | undefined, fallback = 0) {
  if (raw === undefined) return fallback;
  const parsed = parseWholeNumberInput(raw);
  if (!parsed.ok) throw new Error("Check the highlighted empties fields.");
  return parsed.value;
}

function add(map: Map<string, number>, key: string, amount: number) {
  if (!amount) return;
  map.set(key, (map.get(key) ?? 0) + amount);
}

function take(map: Map<string, number>, key: string, amount: number) {
  if (!amount) return;
  const current = map.get(key) ?? 0;
  if (amount > current)
    throw new Error("The selected empty crates or empty bottles exceed what was returned.");
  const next = current - amount;
  if (next) map.set(key, next);
  else map.delete(key);
}

function productFor(line: DraftLine, catalog: SaleCatalog) {
  const product = catalog.products.find((item) => item.id === line.productId);
  if (!product) throw new Error("A drink is no longer available.");
  return product;
}

function totalReturnableBottles(line: DraftLine, product: SaleProduct) {
  if (!product.bottles_returnable) return 0;
  const fraction =
    (line.quantity.eighths
      ? line.quantity.eighths / 8
      : line.quantity.fraction / 4) * product.bottles_per_crate;
  if (!Number.isSafeInteger(fraction))
    throw new Error(`${product.name}: Check the bottle quantity.`);
  const total =
    line.quantity.crates * product.bottles_per_crate +
    fraction +
    line.quantity.bottles;
  if (!Number.isSafeInteger(total))
    throw new Error("That quantity is too large.");
  return total;
}

function cratePocket(catalog: SaleCatalog, id: string) {
  return (
    catalog.crateTypes.find((crate) => crate.id === id)?.pocket_count ?? null
  );
}

function canonicalBottleType(catalog: SaleCatalog, crateTypeId: string) {
  const types = new Set(
    catalog.products
      .filter(
        (product) =>
          product.crate_type_id === crateTypeId &&
          product.bottles_returnable &&
          product.bottle_type,
      )
      .map((product) => product.bottle_type as string),
  );
  return types.size === 1 ? [...types][0] : null;
}

function parseActualCounts(
  values: Record<string, string>,
  allowed: Set<string>,
  label: string,
) {
  const result = new Map<string, number>();
  for (const [id, raw] of Object.entries(values)) {
    if (!allowed.has(id))
      throw new Error(
        `${label} type is no longer available. Review the empties.`,
      );
    const value = whole(raw);
    if (value) result.set(id, value);
  }
  return result;
}

export function cratesTakenFor(draft: SaleDraft, line: DraftLine): number {
  const state = draft.emptiesV2 ?? emptyEmptiesV2;
  const value = whole(state.cratesTaken[line.productId], line.quantity.crates);
  if (value > line.quantity.crates)
    throw new Error("Physical crates taken cannot exceed whole crates sold.");
  return value;
}

export function actualSaleEmpties(draft: SaleDraft, catalog: SaleCatalog) {
  return actualEmptiesFromMatch(draft, matchSaleEmpties(draft, catalog));
}

/** Keep actual returned totals tied to the same already-checked line allocation. */
export function actualEmptiesFromMatch(draft: SaleDraft, match: EmptiesMatchResult) {
  assertAllReturnedConfirmed(draft, match);
  const state = draft.emptiesV2 ?? emptyEmptiesV2;
  const crates = new Map<string, number>();
  const bottles = new Map<string, number>();

  if (state.mode === "exact") {
    for (const row of match.lines) {
      add(crates, row.crateTypeId, row.cratesOut);
      if (row.bottleType) add(bottles, row.bottleType, row.bottlesOut);
    }
  } else {
    for (const [id, raw] of Object.entries(state.returnedCrates)) {
      const quantity = whole(raw);
      if (quantity) crates.set(id, quantity);
    }
    for (const [id, raw] of Object.entries(state.returnedBottles)) {
      const quantity = whole(raw);
      if (quantity) bottles.set(id, quantity);
    }
  }

  return {
    crates: [...crates].map(([crateTypeId, quantity]) => ({
      crateTypeId,
      quantity,
    })),
    bottles: [...bottles].map(([bottleType, quantity]) => ({
      bottleType,
      quantity,
    })),
  };
}

export function crateReturnIssues(
  result: EmptiesMatchResult,
  catalog: SaleCatalog,
): CrateReturnIssue[] {
  const issues: CrateReturnIssue[] = [];
  const owedRows = result.lines.filter((line) => line.cratesOwed > 0);

  for (const [returnedCrateTypeId, quantity] of Object.entries(
    result.unmatchedCrates,
  )) {
    if (!quantity) continue;
    if (!owedRows.length) {
      issues.push({
        returnedCrateTypeId,
        quantity,
        owedCrateTypeId: null,
        reason: "unmatched",
      });
      continue;
    }

    const allowedRows = owedRows.filter((row) =>
      catalog.swapRules.some(
        (rule) =>
          rule.owed_crate_type_id === row.crateTypeId &&
          rule.returned_crate_type_id === returnedCrateTypeId,
      ),
    );

    if (allowedRows.length === 1) {
      const returnedPocket = cratePocket(catalog, returnedCrateTypeId);
      const returnedBottleType = canonicalBottleType(
        catalog,
        returnedCrateTypeId,
      );
      if (returnedPocket && returnedBottleType) {
        const matchingBottlesReturned =
          result.unmatchedBottles[returnedBottleType] ?? 0;
        const matchingBottlesNeeded = returnedPocket;
        if (matchingBottlesReturned < matchingBottlesNeeded) {
          issues.push({
            returnedCrateTypeId,
            quantity,
            owedCrateTypeId: allowedRows[0].crateTypeId,
            reason: "incomplete_allowed_swap",
            matchingBottlesReturned,
            matchingBottlesNeeded,
          });
          continue;
        }
      }
    }

    if (allowedRows.length === 0) {
      const returnedPocket = cratePocket(catalog, returnedCrateTypeId);
      const samePocketRows = owedRows.filter(
        (row) => cratePocket(catalog, row.crateTypeId) === returnedPocket,
      );
      const target =
        samePocketRows.length === 1
          ? samePocketRows[0]
          : owedRows.length === 1
            ? owedRows[0]
            : null;
      if (target) {
        issues.push({
          returnedCrateTypeId,
          quantity,
          owedCrateTypeId: target.crateTypeId,
          reason: "not_allowed",
        });
        continue;
      }
    }

    issues.push({
      returnedCrateTypeId,
      quantity,
      owedCrateTypeId: null,
      reason: "unmatched",
    });
  }

  return issues;
}

export function matchSaleEmpties(
  draft: SaleDraft,
  catalog: SaleCatalog,
): EmptiesMatchResult {
  return matchDraftEmpties(draft, catalog, false);
}

/** Isolated mixed-sale contract. The old writer is not opted in. */
export function matchMixedSaleEmpties(draft: SaleDraft, catalog: SaleCatalog): EmptiesMatchResult {
  return matchDraftEmpties(draft, catalog, true);
}

function mixedProducts(draft: SaleDraft) {
  const modes = new Map<string, Set<string>>();
  for (const line of draft.lines) {
    const seen = modes.get(line.productId) ?? new Set<string>();
    const mode = line.priceMode;
    if (!mode || !["retail", "wholesale"].includes(mode) || seen.has(mode))
      throw new Error("Check the pricing on each drink line.");
    if (mode === "retail" && (line.quantity.crates || line.quantity.fraction || line.quantity.eighths))
      throw new Error("Use bottles for a retail line.");
    seen.add(mode);
    modes.set(line.productId, seen);
  }
  return new Set([...modes.entries()].filter(([, seen]) => seen.size > 1).map(([id]) => id));
}

function matchDraftEmpties(
  draft: SaleDraft, catalog: SaleCatalog, mixed: boolean,
): EmptiesMatchResult {
  if (!draft.lines.length)
    throw new Error("Add drinks before recording empties.");

  const state = draft.emptiesV2 ?? emptyEmptiesV2;
  const mixedIds = mixed ? mixedProducts(draft) : new Set<string>();
  // Old manual replacement choices identify only the product. Do not
  // guess which of two distinct lines a held or substituted empty belongs to.
  if (state.mode === "actual" && (state.decisions ?? []).some(choice => mixedIds.has(choice.productId)))
    throw new Error("Review replacement empties for the separate drink lines.");
  const results: EmptiesLineResult[] = draft.lines.map((line) => {
    const product = productFor(line, catalog);
    // The single product-level crate override belongs to its wholesale
    // line; the retail line has bottles but no physical crate.
    const cratesOut = mixedIds.has(line.productId) && line.priceMode === "retail"
      ? 0 : cratesTakenFor(draft, line);
    const setupIssue = saleProductSetupIssue(product);
    if (setupIssue) throw new Error(`${product.name}: ${setupIssue}`);
    const bottlesOut = totalReturnableBottles(line, product);
    return {
      productId: line.productId,
      crateTypeId: product.crate_type_id,
      bottleType: product.bottle_type,
      cratesOut,
      bottlesOut,
      cratesSettled: 0,
      bottlesSettled: 0,
      cratesOwed: cratesOut,
      bottlesOwed: bottlesOut,
    };
  });

  const actualCrates = new Map<string, number>();
  const actualBottles = new Map<string, number>();

  if (state.mode === "exact") {
    for (const row of results) {
      add(actualCrates, row.crateTypeId, row.cratesOut);
      if (row.bottleType) add(actualBottles, row.bottleType, row.bottlesOut);
    }
  } else {
    const crateIds = new Set(catalog.crateTypes.map((crate) => crate.id));
    const bottleTypes = new Set(
      catalog.products
        .map((product) => product.bottle_type)
        .filter((value): value is string => Boolean(value)),
    );
    for (const [id, value] of parseActualCounts(
      state.returnedCrates,
      crateIds,
      "Empty crate",
    ))
      actualCrates.set(id, value);
    for (const [id, value] of parseActualCounts(
      state.returnedBottles,
      bottleTypes,
      "Empty bottle",
    ))
      actualBottles.set(id, value);
  }

  // 1. Exact complete packages settle first.
  for (const row of results) {
    if (!row.bottleType || !row.cratesOwed || row.bottlesOwed <= 0) continue;
    const pocket = cratePocket(catalog, row.crateTypeId);
    if (!pocket) continue;
    const complete = Math.min(
      row.cratesOwed,
      actualCrates.get(row.crateTypeId) ?? 0,
      Math.floor((actualBottles.get(row.bottleType) ?? 0) / pocket),
      Math.floor(row.bottlesOwed / pocket),
    );
    if (!complete) continue;
    take(actualCrates, row.crateTypeId, complete);
    take(actualBottles, row.bottleType, complete * pocket);
    row.cratesSettled += complete;
    row.bottlesSettled += complete * pocket;
    row.cratesOwed -= complete;
    row.bottlesOwed -= complete * pocket;
  }

  // 2. Explicitly allowed swaps only settle as complete packages.
  const swaps: EmptiesSwap[] = [];
  function applyConfiguredSwaps(rows: EmptiesLineResult[]) {
    for (const row of rows) {
      if (!row.cratesOwed || !row.bottleType) continue;
      const expectedPocket = cratePocket(catalog, row.crateTypeId);
      if (!expectedPocket) continue;
      const allowed = catalog.swapRules
        .filter((rule) => rule.owed_crate_type_id === row.crateTypeId)
        .map((rule) => rule.returned_crate_type_id)
        .sort();

      for (const returnedType of allowed) {
        if (!row.cratesOwed || row.bottlesOwed < expectedPocket) break;
        const returnedPocket = cratePocket(catalog, returnedType);
        const returnedBottleType = canonicalBottleType(catalog, returnedType);
        // Different capacities are never silently treated as equivalent.
        if (
          returnedPocket !== expectedPocket ||
          !returnedBottleType ||
          returnedType === row.crateTypeId
        )
          continue;
        const quantity = Math.min(
          row.cratesOwed,
          actualCrates.get(returnedType) ?? 0,
          Math.floor(
            (actualBottles.get(returnedBottleType) ?? 0) / returnedPocket,
          ),
          Math.floor(row.bottlesOwed / expectedPocket),
        );
        if (!quantity) continue;
        take(actualCrates, returnedType, quantity);
        take(actualBottles, returnedBottleType, quantity * returnedPocket);
        row.cratesSettled += quantity;
        row.bottlesSettled += quantity * expectedPocket;
        row.cratesOwed -= quantity;
        row.bottlesOwed -= quantity * expectedPocket;
        const existing = swaps.find(
          (swap) =>
            swap.owedCrateTypeId === row.crateTypeId &&
            swap.returnedCrateTypeId === returnedType,
        );
        if (existing) existing.quantity += quantity;
        else
          swaps.push({
            owedCrateTypeId: row.crateTypeId,
            returnedCrateTypeId: returnedType,
            quantity,
          });
      }
    }
  }
  const decisions = state.mode === "actual" ? (state.decisions ?? []) : [];
  const crateDecisions = decisions.filter((choice) => choice.kind === "crate");
  const bottleDecisions = decisions.filter((choice) => choice.kind === "bottle");
  const explicitCrateProducts = new Set(
    crateDecisions.map((choice) => choice.productId),
  );
  // If there are no explicit crate choices, settle complete compatible
  // crates *before* deciding how to handle extra loose bottles. Otherwise a
  // bottle decision could claim bottles already needed by an accepted swap.
  if (!crateDecisions.length) applyConfiguredSwaps(results);

  // 3. An exact physical crate can still settle the crate even when its
  // bottles are incomplete or mixed.
  for (const row of results) {
    if (!row.cratesOwed) continue;
    const quantity = Math.min(
      row.cratesOwed,
      actualCrates.get(row.crateTypeId) ?? 0,
    );
    if (!quantity) continue;
    take(actualCrates, row.crateTypeId, quantity);
    row.cratesSettled += quantity;
    row.cratesOwed -= quantity;
  }

  // 4. Remaining bottles settle only their exact bottle type.
  for (const row of results) {
    if (!row.bottlesOwed || !row.bottleType) continue;
    const quantity = Math.min(
      row.bottlesOwed,
      actualBottles.get(row.bottleType) ?? 0,
    );
    if (!quantity) continue;
    take(actualBottles, row.bottleType, quantity);
    row.bottlesSettled += quantity;
    row.bottlesOwed -= quantity;
  }

  const assigned = new Map<string, number>();
  if (decisions.length > 1000) throw new Error("Check the empties choices.");
  function processDecisions(choices: typeof decisions) {
    for (const choice of choices) {
    const row = results.find((item) => item.productId === choice.productId);
    const quantity = whole(choice.quantity);
    if (
      !row ||
      !quantity ||
      !["crate", "bottle"].includes(choice.kind) ||
      !["accept", "hold"].includes(choice.decision)
    )
      throw new Error("Check the empties choices.");
    const isCrate = choice.kind === "crate";
    const owedType = isCrate ? row.crateTypeId : row.bottleType;
    const key = `${row.productId}:${choice.kind}`;
    const availableOwed = isCrate ? row.cratesOwed : row.bottlesOwed;
    if (
      !owedType ||
      choice.returnedType === owedType ||
      quantity + (assigned.get(key) ?? 0) > availableOwed
    )
      throw new Error("Choose different empties only for what is still owed.");
    if (
      isCrate &&
      choice.decision === "accept" &&
      cratePocket(catalog, choice.returnedType) !==
        cratePocket(catalog, row.crateTypeId)
    )
      throw new Error(
        "The replacement crate must have the same number of spaces.",
      );
    if (
      isCrate &&
      choice.decision === "accept" &&
      (!cratePocket(catalog, row.crateTypeId) ||
        !cratePocket(catalog, choice.returnedType))
    )
      throw new Error("Set the crate size before choosing a replacement.");
    take(isCrate ? actualCrates : actualBottles, choice.returnedType, quantity);
    // Held empties stay owed; accepted empties settle only this choice's type.
    if (choice.decision === "accept") {
      if (isCrate) {
        row.cratesSettled += quantity;
        row.cratesOwed -= quantity;
      } else {
        row.bottlesSettled += quantity;
        row.bottlesOwed -= quantity;
      }
    } else assigned.set(key, (assigned.get(key) ?? 0) + quantity);
    }
  }

  // Respect manual crate Accept/Hold choices first, then settle any unrelated
  // compatible crate swaps. Bottle decisions are checked last, against the
  // true remaining bottle obligation after those crates have been accounted for.
  processDecisions(crateDecisions);
  if (crateDecisions.length)
    applyConfiguredSwaps(
      results.filter((row) => !explicitCrateProducts.has(row.productId)),
    );
  processDecisions(bottleDecisions);

  return {
    decisions,
    lines: results,
    swaps,
    unmatchedCrates: Object.fromEntries(actualCrates),
    unmatchedBottles: Object.fromEntries(actualBottles),
    hasShortage: results.some(
      (row) => row.cratesOwed > 0 || row.bottlesOwed > 0,
    ),
  };
}
