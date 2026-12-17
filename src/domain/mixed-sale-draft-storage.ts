import type { CheckoutDraftScope } from "./checkout-draft-scope.ts";
import { emptySaleDrafts, parseMixedSaleDraftState, type SaleDrafts } from "./sale-drafts.ts";

type DepotScope = Extract<CheckoutDraftScope, { kind: "depot" }>;
type ReadResult =
  | { status: "missing" }
  | { status: "held" }
  | { status: "loaded"; state: SaleDrafts };

/** Candidate-only storage: never fall back to the operational depot or shop key. */
export function mixedDepotDraftKey(scope: DepotScope) {
  return `depotflow:review-mixed-sale:v1:${encodeURIComponent(scope.ownerId)}:${encodeURIComponent(scope.businessId)}`;
}

export function packMixedDepotDrafts(scope: DepotScope, state: SaleDrafts): string {
  const raw = JSON.stringify({ key: mixedDepotDraftKey(scope), state });
  if (unpackMixedDepotDrafts(scope, raw).status !== "loaded") {
    throw new Error("This mixed-sale draft cannot be reopened safely.");
  }
  return raw;
}

export function unpackMixedDepotDrafts(scope: DepotScope, raw: string | null): ReadResult {
  if (raw === null) return { status: "missing" };
  try {
    const bundle = JSON.parse(raw);
    if (!bundle || bundle.key !== mixedDepotDraftKey(scope) ||
        !bundle.state || !("active" in bundle.state))
      return { status: "held" };
    const state = parseMixedSaleDraftState(JSON.stringify(bundle.state));
    if (state === emptySaleDrafts) return { status: "held" };
    return { status: "loaded", state };
  } catch {
    return { status: "held" };
  }
}
