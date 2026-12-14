import { readPackingSaleDraft, readPackingDepositConfirmation, type PackingDepositConfirmation } from "./packing-sale-draft.ts";
import { isUuid } from "./ids.ts";
import { paymentMethods, type MultiMethodAmounts } from "./multi-tenders.ts";
import type { SaleTenderMethod } from "./sale-tenders.ts";
import {
  emptySaleDraft,
  readSaleDraft,
  changeSaleCustomer,
  type SaleDraft,
} from "./sale-builder.ts";
export type StoredSaleDraft = {
  id: string;
  draft: SaleDraft;
  pausedAt: string | null;
  resumedAt?: string | null;
  saveUncertain?: boolean;
};
export type SaleDrafts = {
  version: 2;
  active: StoredSaleDraft | null;
  paused: StoredSaleDraft[];
};
export const emptySaleDrafts: SaleDrafts = {
  version: 2,
  active: null,
  paused: [],
};

export const isSaleRequestId = isUuid;

export function replaceActiveSaleId(
  state: SaleDrafts,
  expectedId: string,
  requestId: string,
): SaleDrafts {
  if (state.active?.id !== expectedId)
    throw new Error("The active sale changed. Open it again before saving.");
  if (!isSaleRequestId(requestId))
    throw new Error("Could not prepare this sale for saving.");
  if (state.paused.some((entry) => entry.id === requestId))
    throw new Error("Could not prepare this sale for saving.");
  return {
    ...state,
    active: { ...state.active, id: requestId },
  };
}
/**
 * The database has fenced this exact failed split request ID: no later writer
 * can commit it. Rotate identity atomically before unlocking the draft, so
 * an operator can safely switch to single method without reusing that ID.
 */
export function recoverConfirmedUnsavedSplit(
  state: SaleDrafts,
  expectedId: string,
  newId: string,
): SaleDrafts {
  if (state.active?.id !== expectedId || state.active.saveUncertain !== true)
    throw new Error("The active sale changed. Check Sale again before editing.");
  if (!isSaleRequestId(expectedId) || !isSaleRequestId(newId) ||
      newId === expectedId || state.paused.some((entry) => entry.id === newId))
    throw new Error("Could not prepare a new sale request ID.");
  return {
    ...state,
    active: {
      ...state.active,
      id: newId,
      saveUncertain: false,
      draft: { ...state.active.draft, step: "payment" },
    },
  };
}

export function setActiveSaleSaveUncertain(
  state: SaleDrafts,
  expectedId: string,
  saveUncertain: boolean,
): SaleDrafts {
  if (state.active?.id !== expectedId)
    throw new Error("The active sale changed. Open it again before saving.");
  return {
    ...state,
    active: { ...state.active, saveUncertain },
  };
}


/** Persist the exact separately collected crate deposit and lock the sale in
 * one local-draft mutation. An in-flight or changed draft is never rewritten. */
export function lockActivePaidPackingSale(
 state:SaleDrafts, expectedId:string, expectedResumedAt:string|null, expectedDraft:SaleDraft,
 confirmation:PackingDepositConfirmation, ordinaryConfirmation?:PackingDepositConfirmation,
):SaleDrafts {
 const active=state.active;
 const deposit=readPackingDepositConfirmation(confirmation);
 const ordinaryDeposit=ordinaryConfirmation===undefined?undefined:readPackingDepositConfirmation(ordinaryConfirmation);
 if (!active || !isSaleRequestId(expectedId) || active.id!==expectedId ||
    (active.resumedAt??null)!==expectedResumedAt || active.saveUncertain ||
    active.draft.step!=="review" || JSON.stringify(active.draft)!==JSON.stringify(expectedDraft))
   throw new Error("The active sale changed. Check it again before recording the crate deposit.");
 const packing=readPackingSaleDraft(active.draft.packing,active.draft.customerId);
 if (!packing || packing==="needs_review" || !deposit)
   throw new Error("The active sale needs a valid carry-crate deposit review.");
 if (ordinaryConfirmation!==undefined&&!ordinaryDeposit)
   throw new Error("Check the separate empties deposit before saving.");
 // Do not silently preserve an old confirmation after the operator
 // reopens a proved unsaved draft and re-reviews the current amounts.
 const frozen={customerId:packing.customerId,selected:packing.selected,deposit,...(ordinaryDeposit?{ordinaryDeposit}:{})};
 const next=updateActiveSale(state,expectedId,{packing:frozen},expectedId);
 const locked=setActiveSaleSaveUncertain(next,expectedId,true);
 const restored=readSaleDrafts(JSON.stringify(locked)).active;
 if (restored?.id!==expectedId || restored.saveUncertain!==true ||
     JSON.stringify(restored.draft.packing)!==JSON.stringify(locked.active?.draft.packing))
   throw new Error("The active sale could not keep its deposit confirmations for recovery.");
 return locked;
}

export function hasSaleWork(draft: SaleDraft) {
  return Boolean(draft.customerId || draft.lines.length);
}
export function readSaleDrafts(raw: string | null): SaleDrafts {
  try {
    const data = JSON.parse(raw ?? "null");
    if (data?.version !== 2 || !Array.isArray(data.paused))
      return emptySaleDrafts;
    const entries = [...(data.active ? [data.active] : []), ...data.paused];
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length)
      return emptySaleDrafts;
    for (const entry of entries) {
      if (
        typeof entry.id !== "string" ||
        !entry.id ||
        readSaleDraft(JSON.stringify(entry.draft)) === emptySaleDraft
      )
        return emptySaleDrafts;
      if (
        entry !== data.active &&
        (typeof entry.pausedAt !== "string" ||
          !Number.isFinite(Date.parse(entry.pausedAt)))
      )
        return emptySaleDrafts;
    }
    return {
      version: 2,
      active: data.active
        ? {
            ...data.active,
            saveUncertain: data.active.saveUncertain === true,
            draft: cleanDraft(data.active.draft),
          }
        : null,
      paused: data.paused.map((entry: StoredSaleDraft) => ({
        ...entry,
        saveUncertain: entry.saveUncertain === true,
        draft: cleanDraft(entry.draft),
      })),
    };
  } catch {
    return emptySaleDrafts;
  }
}
// Keep customer identity only, never a typed phone/name search or contact record.
function cleanDraft(draft: SaleDraft): SaleDraft {
  // Preserve existing valid quantities and empties exactly; old saved drafts
  // predate the separate previous-debt payment field.
  const {packing: rawPacking,...rest}=draft;
  const packing=readPackingSaleDraft(rawPacking,draft.customerId);
  return {
    ...rest,
    ...(packing===undefined?{}:{packing}),
    oldDebtPaid: typeof draft.oldDebtPaid === "string" ? draft.oldDebtPaid : "0",
    paymentMode: draft.paymentMode === "split" ? "split" : draft.paymentMode === "multi" ? "multi" : "single",
    multiMethods: Array.isArray(draft.multiMethods) && draft.multiMethods.length <= 3 &&
      draft.multiMethods.every(m => paymentMethods.includes(m as SaleTenderMethod)) &&
      new Set(draft.multiMethods).size === draft.multiMethods.length ? [...draft.multiMethods] : [],
    multiReceived: Object.fromEntries(paymentMethods.map(m => [m,
      typeof draft.multiReceived?.[m] === "string" ? draft.multiReceived[m] : "0"])) as MultiMethodAmounts,
    multiOldDebt: Object.fromEntries(paymentMethods.map(m => [m,
      typeof draft.multiOldDebt?.[m] === "string" ? draft.multiOldDebt[m] : "0"])) as MultiMethodAmounts,
    splitCash: typeof draft.splitCash === "string" ? draft.splitCash : "0",
    splitTransfer: typeof draft.splitTransfer === "string" ? draft.splitTransfer : "0",
    splitCashToSale: typeof draft.splitCashToSale === "string" ? draft.splitCashToSale : "",
    customerQuery: "",
  };
}
export function updateActiveSale(
  state: SaleDrafts,
  expectedId: string | null,
  patch: Partial<SaleDraft>,
  newId: string,
): SaleDrafts {
  if ((state.active?.id ?? null) !== expectedId)
    throw new Error("The active sale changed. Open it again before editing.");
  return {
    ...state,
    active: {
      id: expectedId ?? newId,
      pausedAt: null,
      resumedAt: state.active?.resumedAt ?? null,
      saveUncertain: state.active?.saveUncertain ?? false,
      draft: cleanDraft({
        ...(state.active?.draft ?? emptySaleDraft),
        ...patch,
      }),
    },
  };
}
export function parkActiveSale(
  state: SaleDrafts,
  expectedId: string | null,
  now: string,
): SaleDrafts {
  if ((state.active?.id ?? null) !== expectedId)
    throw new Error("The active sale changed. Open it again.");
  return {
    ...state,
    active: null,
    paused:
      state.active && hasSaleWork(state.active.draft)
        ? [...state.paused, { ...state.active, pausedAt: now }]
        : state.paused,
  };
}
export function resumeSale(
  state: SaleDrafts,
  id: string,
  now: string,
): SaleDrafts {
  const target = state.paused.find((entry) => entry.id === id);
  if (!target) throw new Error("This paused sale is no longer available.");
  const next = parkActiveSale(state, state.active?.id ?? null, now);
  return {
    ...next,
    active: { ...target, pausedAt: null, resumedAt: now },
    paused: next.paused.filter((entry) => entry.id !== id),
  };
}
export function cancelSale(state: SaleDrafts, id: string): SaleDrafts {
  return {
    ...state,
    active: state.active?.id === id ? null : state.active,
    paused: state.paused.filter((entry) => entry.id !== id),
  };
}
export function completeSale(state: SaleDrafts, id: string): SaleDrafts {
  if (state.active?.id !== id)
    throw new Error("The active sale changed. Open it again.");
  return { ...state, active: null };
}

/** Returning from customer creation changes only the customer and sale step. */
export function selectSaleCustomer(
  state: SaleDrafts,
  expectedId: string | null,
  customerId: string,
  newId: string,
) {
  return updateActiveSale(
    state,
    expectedId,
    changeSaleCustomer(state.active?.draft ?? emptySaleDraft, customerId),
    newId,
  );
}
