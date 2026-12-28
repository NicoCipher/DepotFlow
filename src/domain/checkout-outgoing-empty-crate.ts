import { isUuid } from "./ids.ts";

type CrateIdentity = {
  id: string;
  pocketCount: number;
  businessId: string;
  isLegacy: boolean;
  family: string;
};

type OutgoingCrateInput = {
  businessId: string;
  customerId: string;
  selectedCrateId: string;
  confirmedCrateId: string;
  quantity: number;
  observedAvailable: number | null;
};

/** Prepare preview evidence for a separate issue from empty crate stock.
 * A half-crate drink sale must not be rewritten as a whole-crate sale.
 * The authoritative save must validate this identity and stock under lock. */
export function previewCheckoutOutgoingCrate(
  input: OutgoingCrateInput,
  crate: CrateIdentity | undefined,
) {
  if (!isUuid(input.customerId) || !isUuid(input.businessId) || !isUuid(input.selectedCrateId) ||
      !crate || crate.businessId !== input.businessId || crate.id !== input.selectedCrateId ||
      crate.id !== input.confirmedCrateId || crate.isLegacy || !crate.family.trim() ||
      !Number.isSafeInteger(crate.pocketCount) || crate.pocketCount < 1 || crate.pocketCount > 120)
    return { kind: "identity-required" } as const;
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 100)
    return { kind: "invalid-quantity" } as const;
  if (input.observedAvailable === null || !Number.isSafeInteger(input.observedAvailable) ||
      input.observedAvailable < 0)
    return { kind: "stock-unverified" } as const;
  if (input.quantity > input.observedAvailable)
    return { kind: "not-enough-stock" } as const;

  return {
    kind: "ready",
    businessId: input.businessId,
    customerId: input.customerId,
    crateTypeId: crate.id,
    pocketCount: crate.pocketCount,
    family: crate.family,
    quantity: input.quantity,
    emptyCrateStockDelta: -input.quantity,
    customerCrateOwedDelta: input.quantity,
  } as const;
}

/** Review one physical stock entry per selected crate type. This prepares a
 * stable payload only; the database must recheck and write the entire set in
 * the sale transaction, not commit individual crates one by one. */
export function previewCheckoutOutgoingCrates(
  scope: Pick<OutgoingCrateInput, "businessId" | "customerId">,
  selections: readonly {
    crateTypeId: string;
    family: string;
    pocketCount: number;
    quantity: number;
    observedAvailable: number;
  }[],
  stock: ReadonlyMap<string, CrateIdentity & { available: number }>,
) {
  if (selections.length < 1 || selections.length > 30)
    return { kind: "invalid-selection" } as const;
  const seen = new Set<string>();
  const crates = [];
  for (const selection of selections) {
    if (seen.has(selection.crateTypeId)) return { kind: "invalid-selection" } as const;
    seen.add(selection.crateTypeId);
    const current = stock.get(selection.crateTypeId);
    const checked = previewCheckoutOutgoingCrate({
      ...scope,
      selectedCrateId: selection.crateTypeId,
      confirmedCrateId: selection.crateTypeId,
      quantity: selection.quantity,
      observedAvailable: selection.observedAvailable,
    }, current);
    if (checked.kind !== "ready")
      return { kind: checked.kind, crateTypeId: selection.crateTypeId } as const;
    if (current?.available !== selection.observedAvailable ||
        checked.family !== selection.family || checked.pocketCount !== selection.pocketCount)
      return { kind: "review-changed", crateTypeId: selection.crateTypeId } as const;
    crates.push({ ...checked, observedAvailable: selection.observedAvailable });
  }
  crates.sort((a, b) => a.crateTypeId < b.crateTypeId ? -1 : a.crateTypeId > b.crateTypeId ? 1 : 0);
  return { kind: "ready", crates } as const;
}
