"use client";

import { CheckoutBareCratePicker } from "./checkout-bare-crate-picker";
import type { CheckoutRuntime } from "./checkout-runtime";
import { SaleFeedback } from "./sale-feedback";
import { useEffect, useState } from "react";
import Link from "next/link";
import { SaleIcon } from "@/components/sale-icon";
import { CustomerIcon } from "@/components/customer-icon";
import { EmptyQuantityRow } from "@/components/empty-quantity-row";
import { BulkEmptyReturnGroup } from "@/components/bulk-empty-return-group";
import { bulkReturnGroups, bulkReturnParts } from "@/domain/bulk-empties";
import {
  balanceKey,
  eligibleOlderCreditUnits,
  formatExtraEmptyDecision,
  hasUnresolvedExtraEmpties,
  remainingUnmatchedAfterExtraEmpties,
  replaceExtraEmptyDecisionsForPiece,
  type CheckoutExtraEmptyBalance,
  type CheckoutExtraEmptyDecision,
} from "@/domain/checkout-extra-empties-draft";
import { WALK_IN } from "@/domain/walk-in-sale";
import {
  crateReturnIssues,
  allReturnedConfirmationKey,
  hasConfirmedAllReturned,
  isQuickRetailEmptiesSale,
  paymentStepAfterEmpties,
  depositSetupIssues,
  matchSaleEmpties,
  leaveUnrelatedEmptiesOutOfSale,
  missingEmptiesMessage,
  nothingReturnedState,
  simpleBottleReturnChoice,
  type EmptiesMatchResult,
} from "@/domain/sale-empties";
import type { SaleCatalog, SaleDraft } from "@/domain/sale-builder";
import { wholeNumberInputMessage } from "@/domain/sale-input";
import { formatSaleTicketNaira } from "@/domain/sale-ticket-money";

type Props = {
  draft: SaleDraft;
  catalog: SaleCatalog;
  update: (patch: Partial<SaleDraft>) => void;
  onBack: () => void;
  businessId?: string;
  extraEmptiesEnabled?: boolean;
  previewOlderEmpties?: (
    customerId: string,
    crateIds: string[],
    bottleTypes: string[],
  ) => Promise<{ ok: true; balances: CheckoutExtraEmptyBalance[] } | { ok: false; message: string }>;
  allowDepositCheckout?: (result: EmptiesMatchResult) => boolean;
  oweEmptiesOffer?: (result: EmptiesMatchResult) => string | null;
  optionalDepositOffer?: (result: EmptiesMatchResult) => { selectionKey: string; amount: number } | null;
  quoteDepositAmount?: (result: EmptiesMatchResult) => number | null;
  describeDepositIssue?: (result: EmptiesMatchResult) => { message: string; canOpenPrices: boolean } | null;
  refreshDepositPrices?: () => void;
  carryCrateStock?: CheckoutRuntime["bareCrates"];
  combinedCarryDepositEnabled?: boolean;
  newDepositTerms?: boolean;
};

function add(map: Record<string, string>, key: string, amount: number) {
  if (!amount) return;
  map[key] = String(Number(map[key] ?? "0") + amount);
}

function selectDefaultZero(event: { currentTarget: HTMLInputElement }) {
  if (event.currentTarget.value === "0") event.currentTarget.select();
}

export function SaleEmptiesStep({ draft, catalog, update, onBack, businessId, extraEmptiesEnabled, previewOlderEmpties, allowDepositCheckout, oweEmptiesOffer, optionalDepositOffer, quoteDepositAmount, describeDepositIssue, refreshDepositPrices, carryCrateStock, combinedCarryDepositEnabled, newDepositTerms }: Props) {
  const state = draft.emptiesV2;
  const [choice, setChoice] = useState({
    productId: "",
    kind: "crate" as "crate" | "bottle",
    returnedType: "",
    quantity: "1",
    decision: "hold" as "accept" | "hold",
  });
  const [choiceError, setChoiceError] = useState("");
  const [showAdvancedDecision, setShowAdvancedDecision] = useState(false);
  const [separateConfirmation, setSeparateConfirmation] = useState("");
  const [extraCrates, setExtraCrates] = useState<string[]>([]);
  const [extraBottles, setExtraBottles] = useState<string[]>([]);
  const [olderBalanceState, setOlderBalanceState] = useState<{
    key: string;
    loading: boolean;
    balances: CheckoutExtraEmptyBalance[];
    error: string;
  }>({ key: "", loading: false, balances: [], error: "" });
  const customer = catalog.customers.find(
    (item) => item.id === draft.customerId,
  );
  const crateName = new Map(
    catalog.crateTypes.map((crate) => [crate.id, crate.name]),
  );
  const productName = new Map(
    catalog.products.map((product) => [
      product.id,
      [product.name, product.size].filter(Boolean).join(" "),
    ]),
  );
  const bottleTypes = Array.from(
    new Set(
      catalog.products
        .filter((product) => product.bottles_returnable && product.bottle_type)
        .map((product) => product.bottle_type as string),
    ),
  ).sort((a, b) => a.localeCompare(b));
  let expected: EmptiesMatchResult | null = null;
  try {
    expected = matchSaleEmpties(
      {
        ...draft,
        emptiesV2: { ...state, mode: "exact", decisions: [] },
      },
      catalog,
    );
  } catch {
    // Validation below explains invalid sale quantities or crates taken.
  }
  const expectedCrateIds = new Set(
    expected?.lines
      .filter((line) => line.cratesOut > 0)
      .map((line) => line.crateTypeId),
  );
  const expectedBottleTypes = new Set(
    expected?.lines
      .filter((line) => line.bottlesOut > 0 && line.bottleType)
      .map((line) => line.bottleType as string),
  );
  const visibleCrateIds = new Set([
    ...expectedCrateIds,
    ...extraCrates,
    ...Object.entries(state.returnedCrates)
      .filter(([, value]) => value !== "0")
      .map(([id]) => id),
  ]);
  const visibleBottleTypes = new Set([
    ...expectedBottleTypes,
    ...extraBottles,
    ...Object.entries(state.returnedBottles)
      .filter(([, value]) => value !== "0")
      .map(([type]) => type),
  ]);
  const otherCrates = catalog.crateTypes.filter(
    (crate) => !visibleCrateIds.has(crate.id),
  );
  const otherBottles = bottleTypes.filter(
    (type) => !visibleBottleTypes.has(type),
  );

  const cratesTakenErrors: Record<string, string> = {};
  for (const line of draft.lines.filter((item) => item.quantity.crates > 0)) {
    const raw = state.cratesTaken[line.productId];
    if (raw === undefined) continue;
    const name = productName.get(line.productId) ?? "Drink";
    const message = wholeNumberInputMessage(
      raw,
      `${name} physical crates taken`,
      {
        max: line.quantity.crates,
        maxMessage:
          line.quantity.crates === 1
            ? `This sale has only 1 whole crate of ${name}.`
            : `This sale has only ${line.quantity.crates} whole crates of ${name}.`,
      },
    );
    if (message) cratesTakenErrors[line.productId] = message;
  }

  const returnedCrateErrors: Record<string, string> = {};
  const returnedBottleErrors: Record<string, string> = {};
  if (state.mode === "actual") {
    for (const crate of catalog.crateTypes) {
      const raw = state.returnedCrates[crate.id];
      if (raw === undefined) continue;
      const message = wholeNumberInputMessage(
        raw,
        `${crate.name} empty crates returned`,
      );
      if (message) returnedCrateErrors[crate.id] = message;
    }
    for (const bottleType of bottleTypes) {
      const raw = state.returnedBottles[bottleType];
      if (raw === undefined) continue;
      const message = wholeNumberInputMessage(
        raw,
        `${bottleType} empty bottles returned`,
      );
      if (message) returnedBottleErrors[bottleType] = message;
    }
  }
  const hasFieldErrors =
    Object.keys(cratesTakenErrors).length > 0 ||
    Object.keys(returnedCrateErrors).length > 0 ||
    Object.keys(returnedBottleErrors).length > 0;

  let result: EmptiesMatchResult | null = null;
  let error = "";
  try {
    if (!hasFieldErrors) result = matchSaleEmpties(draft, catalog);
  } catch (cause) {
    error =
      cause instanceof Error ? cause.message : "Check the returned empties.";
  }

  const noneSelected = state.mode === "actual" && state.nothingReturned === true &&
    Object.keys(state.returnedCrates).length === 0 && Object.keys(state.returnedBottles).length === 0 &&
    !state.decisions?.length;
  const editReturns = state.mode === "actual" && !noneSelected;

  function useActualReturns() {
    if (state.mode === "actual") {
      // Reopening the editor never overwrites the counts already entered.
      if (noneSelected) update({ emptiesV2: { ...state, nothingReturned: undefined } });
      return;
    }
    try {
      const exact = expected;
      if (!exact) throw new Error("Check the empties first.");
      const returnedCrates: Record<string, string> = {};
      const returnedBottles: Record<string, string> = {};
      for (const line of exact.lines) {
        add(returnedCrates, line.crateTypeId, line.cratesOut);
        if (line.bottleType)
          add(returnedBottles, line.bottleType, line.bottlesOut);
      }
      update({
        emptiesV2: {
          ...state,
          mode: "actual",
          nothingReturned: undefined,
          confirmedAllReturned: null,
          decisions: [],
          returnedCrates,
          returnedBottles,
        },
      });
    } catch {
      update({ emptiesV2: { ...state, mode: "actual", nothingReturned: undefined, confirmedAllReturned: null } });
    }
  }

  const exactConfirmed = Boolean(expected && hasConfirmedAllReturned(draft, expected));
  const expectedCrates = new Map<string, number>();
  const expectedBottles = new Map<string, number>();
  for (const line of expected?.lines ?? []) {
    expectedCrates.set(line.crateTypeId, (expectedCrates.get(line.crateTypeId) ?? 0) + line.cratesOut);
    if (line.bottleType)
      expectedBottles.set(line.bottleType, (expectedBottles.get(line.bottleType) ?? 0) + line.bottlesOut);
  }
  const totalExpectedCrates = [...expectedCrates.values()].reduce((sum, n) => sum + n, 0);
  const totalExpectedBottles = [...expectedBottles.values()].reduce((sum, n) => sum + n, 0);
  const bulkGroups = expected ? bulkReturnGroups(expected, catalog) : [];
  const visibleBulkGroups = bulkGroups.filter((group) =>
    bulkReturnParts(
      state.returnedCrates[group.crateTypeId] ?? "0",
      state.returnedBottles[group.bottleType] ?? "0",
      group.pocketCount,
    ),
  );
  const bulkCrateIds = new Set(visibleBulkGroups.map((group) => group.crateTypeId));
  const bulkBottleTypes = new Set(visibleBulkGroups.map((group) => group.bottleType));
  const quickRetailSale = carryCrateStock===undefined && isQuickRetailEmptiesSale(draft);

  const shortages =
    result?.lines.filter((line) => line.cratesOwed || line.bottlesOwed) ?? [];
  const crateIssues = result ? crateReturnIssues(result, catalog) : [];
  const combinedShortage=combinedCarryDepositEnabled===true && Boolean(draft.bareCrates?.length);
  const depositBlocked =
    Boolean(customer?.empties_deposit_required) && (shortages.length > 0 || combinedShortage) && !(result && allowDepositCheckout?.(result));
  const missingDepositSetup =
    depositBlocked && !describeDepositIssue && result ? depositSetupIssues(result, catalog) : [];

  const actualCratesDiffer = [...expectedCrates].some(
    ([type, count]) => Number(state.returnedCrates[type] ?? "0") !== count,
  ) || Object.entries(state.returnedCrates).some(([type, value]) => !expectedCrates.has(type) && Number(value) > 0);
  const actualBottlesDiffer = [...expectedBottles].some(
    ([type, count]) => Number(state.returnedBottles[type] ?? "0") !== count,
  ) || Object.entries(state.returnedBottles).some(([type, value]) => !expectedBottles.has(type) && Number(value) > 0);
  const physicalCratesDiffer = draft.lines.some(
    (line) => state.cratesTaken[line.productId] !== undefined && Number(state.cratesTaken[line.productId]) !== line.quantity.crates,
  );
  const actualHasException = actualCratesDiffer || actualBottlesDiffer || physicalCratesDiffer || (state.decisions?.length ?? 0) > 0;

  const afterExtra = result
    ? remainingUnmatchedAfterExtraEmpties(result, draft.extraEmpties)
    : { unmatchedCrates: {}, unmatchedBottles: {}, valid: true };
  const rawUnmatchedCrateTypes = Object.entries(result?.unmatchedCrates ?? {}).filter(([, count]) => count > 0);
  const rawUnmatchedBottleTypes = Object.entries(result?.unmatchedBottles ?? {}).filter(([, count]) => count > 0);
  const unmatchedCrateTypes = Object.entries(afterExtra.unmatchedCrates).filter(([, count]) => count > 0);
  const unmatchedBottleTypes = Object.entries(afterExtra.unmatchedBottles).filter(([, count]) => count > 0);
  const extraLookupKey =
    extraEmptiesEnabled && previewOlderEmpties && customer && draft.customerId !== WALK_IN &&
    (rawUnmatchedCrateTypes.length > 0 || rawUnmatchedBottleTypes.length > 0)
      ? JSON.stringify([
          draft.customerId,
          rawUnmatchedCrateTypes.map(([t]) => t).sort(),
          rawUnmatchedBottleTypes.map(([t]) => t).sort(),
        ])
      : "";
  useEffect(() => {
    if (!extraLookupKey || !previewOlderEmpties || !draft.customerId) return;
    let active = true;
    const crateIds = rawUnmatchedCrateTypes.map(([t]) => t);
    const bottleList = rawUnmatchedBottleTypes.map(([t]) => t);
    void Promise.resolve().then(() => {
      if (!active) return;
      setOlderBalanceState(prev =>
        prev.key === extraLookupKey && prev.balances.length > 0
          ? prev
          : { key: extraLookupKey, loading: true, balances: [], error: "" },
      );
      return previewOlderEmpties(draft.customerId, crateIds, bottleList);
    }).then(res => {
      if (!active || !res) return;
      if (res.ok) {
        setOlderBalanceState({ key: extraLookupKey, loading: false, balances: res.balances, error: "" });
      } else {
        setOlderBalanceState({ key: extraLookupKey, loading: false, balances: [], error: res.message });
      }
    });
    return () => { active = false; };
  }, [extraLookupKey, previewOlderEmpties, draft.customerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const olderBalanceByKey = new Map(
    (olderBalanceState.key === extraLookupKey ? olderBalanceState.balances : []).map(row => [balanceKey(row.kind, row.type), row]),
  );
  const canHandleExtraInline = Boolean(
    extraEmptiesEnabled && previewOlderEmpties && customer && draft.customerId !== WALK_IN &&
    draft.issuedCrate === undefined && draft.bareCrates === undefined,
  );
  const decisionKind = (choice.kind === "crate" && unmatchedCrateTypes.length > 0)
    || (choice.kind === "bottle" && unmatchedBottleTypes.length > 0)
    ? choice.kind : unmatchedCrateTypes.length > 0 ? "crate" : "bottle";
  const availableWrongTypes = decisionKind === "crate" ? unmatchedCrateTypes : unmatchedBottleTypes;
  const missingForChoice = (result?.lines ?? []).filter(
    (line) => decisionKind === "crate" ? line.cratesOwed > 0 : line.bottlesOwed > 0,
  );
  const chosenMissing = missingForChoice.find((line) => line.productId === choice.productId) ?? missingForChoice[0];
  const chosenWrongType = availableWrongTypes.find(([type]) => type === choice.returnedType)?.[0] ?? availableWrongTypes[0]?.[0] ?? "";
  const selectedWasEdited = choice.kind === decisionKind && choice.productId === chosenMissing?.productId && choice.returnedType === chosenWrongType;
  const missingQuantity = chosenMissing ? (decisionKind === "crate" ? chosenMissing.cratesOwed : chosenMissing.bottlesOwed) : 0;
  const wrongQuantity = availableWrongTypes.find(([type]) => type === chosenWrongType)?.[1] ?? 0;
  const suggestedQuantity = String(Math.min(missingQuantity, wrongQuantity));
  const chosenDecisionQuantity = selectedWasEdited && choice.quantity ? choice.quantity : suggestedQuantity;
  const decisionHasUnmatched = unmatchedCrateTypes.length > 0 || unmatchedBottleTypes.length > 0;
  const simpleDecisionPair = !showAdvancedDecision && missingForChoice.length === 1 && availableWrongTypes.length === 1 && wrongQuantity === missingQuantity && wrongQuantity > 0;

  // One wrong loose bottle type should require a decision, not another round
  // of selecting its type and re-entering the same count.
  const simpleBottleReturn = state.mode === "actual" && result
    ? simpleBottleReturnChoice(result)
    : null;

  function decideSimpleBottleReturn(decision: "accept" | "hold") {
    if (!simpleBottleReturn) return;
    const next = {
      ...state,
      decisions: [...(state.decisions ?? []), {
        productId: simpleBottleReturn.productId,
        kind: "bottle" as const,
        returnedType: simpleBottleReturn.returnedType,
        quantity: String(simpleBottleReturn.quantity),
        decision,
      }],
    };
    try {
      matchSaleEmpties({ ...draft, emptiesV2: next }, catalog);
      update({ emptiesV2: next });
      setChoiceError("");
    } catch (cause) {
      setChoiceError(cause instanceof Error ? cause.message : "Check this choice.");
    }
  }

  const unresolvedExtraEmpties = result ? hasUnresolvedExtraEmpties(result, draft.extraEmpties) : false;
  const returnVerified = !hasFieldErrors && !!result && !error &&
    !(state.mode === "exact" && !exactConfirmed) &&
    !(state.mode === "actual" && !(actualHasException || (draft.extraEmpties?.length ?? 0) > 0)) &&
    !unresolvedExtraEmpties;
  const oweOffer = returnVerified && result ? oweEmptiesOffer?.(result) ?? null : null;
  const canEnterPayment = returnVerified && !depositBlocked;
  const requiredDeposit = Boolean(customer?.empties_deposit_required);
  const showDepositHere = Boolean(returnVerified && (result?.hasShortage || combinedShortage) &&
    (quoteDepositAmount && requiredDeposit || (optionalDepositOffer || oweEmptiesOffer) && customer));
  const oneOffOffer = showDepositHere && !requiredDeposit && result && canEnterPayment
    ? optionalDepositOffer?.(result) ?? null : null;
  const scopedDepositIssue = result && (depositBlocked || (showDepositHere && oweOffer && !oneOffOffer))
    ? describeDepositIssue?.(result) : null;
  const depositAmount = showDepositHere && result && canEnterPayment
    ? requiredDeposit ? quoteDepositAmount?.(result) ?? null : oneOffOffer?.amount ?? null : null;
  const startPayment = (choice?: string, oweKey?: string) => {
    if (result && (oweKey ? oweKey === oweOffer : canEnterPayment))
      update({ ...paymentStepAfterEmpties(draft, result), optionalDepositKey: choice, oweEmptiesKey: oweKey,
        ...(combinedShortage||newDepositTerms?{depositAgreement:!oweKey&&(requiredDeposit||choice)&&(result.hasShortage||combinedShortage)
          ? (combinedShortage && draft.depositAgreement ? {...draft.depositAgreement,refundPolicy:"per-piece"} :
             draft.depositAgreement===undefined ? {pricing:"fixed",refundPolicy:"per-piece"} : draft.depositAgreement)
          : undefined}:{}) });
  };

  const depositPanel = showDepositHere ? (
          <section aria-label="Refundable deposit" className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-bold">Refundable deposit</p>
              {depositAmount !== null && <p className="font-bold tabular-nums">{formatSaleTicketNaira(depositAmount)}</p>}
            </div>
            {depositAmount !== null ? (
              <>
                <p className="mt-1 text-xs">Not part of the drinks bill.</p>
                <button type="button" onClick={() => startPayment(oneOffOffer?.selectionKey)} className="primary mt-2 min-h-11 w-full">
                  Continue with deposit
                </button>
              </>
            ) : scopedDepositIssue ? (
              <div className="mt-1 space-y-2 text-sm text-amber-950" role="alert">
                <p>{scopedDepositIssue.message}</p>
                {businessId && scopedDepositIssue.canOpenPrices && <Link href={`/businesses/${businessId}/deposit-prices`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-bold text-[#104e3a] no-underline">Open deposit prices <SaleIcon name="arrow" className="size-4"/></Link>}
                {scopedDepositIssue.canOpenPrices && refreshDepositPrices && <button type="button" onClick={refreshDepositPrices} className="ml-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-bold">Refresh prices</button>}
              </div>
            ) : (
              <p className="mt-1 text-xs">
                {result && (exactConfirmed || editReturns) && !result.hasShortage &&
                  !unresolvedExtraEmpties ? "No deposit needed."
                  : !requiredDeposit && result && canEnterPayment && result.hasShortage
                    ? "Can’t verify a deposit yet. You can continue without one."
                    : "Choose what came back to see if a deposit is due."}
              </p>
            )}
            {oweOffer && (
              <button type="button" className="secondary mt-2 min-h-11 w-full"
                onClick={() => startPayment(undefined,oweOffer)}>Let customer owe the empties</button>
            )}
            {oweOffer && (
              <p className="mt-1 text-xs">No deposit is collected. The missing crates or bottles stay owed.</p>
            )}
          </section>
  ) : null;

  return (
    <>
      <section aria-labelledby="empties-choice-heading" className="space-y-2">
        <h2 id="empties-choice-heading" className="sr-only">What came back?</h2>
        {expected && (
          <div className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-2.5 pt-2.5 pb-1 sm:px-3">
            <p className="mb-1.5 text-xs font-semibold text-stone-600">Expected with this sale</p>
            <dl className="grid grid-cols-2 gap-2">
              {([
                {icon:"crate",count:totalExpectedCrates,label:"Empty crates"},
                {icon:"bottle",count:totalExpectedBottles,label:"Empty bottles"},
              ] as const).map(({icon,count,label}) => (
                <div key={icon} className="flex min-w-0 items-center justify-between gap-1.5 rounded-lg bg-[var(--surface-soft)] px-2 py-1.5">
                  <dt className="flex min-w-0 items-center gap-2 text-xs leading-tight text-stone-600">
                    <CustomerIcon name={icon} className="size-5 shrink-0 text-emerald-800 dark:text-emerald-200"/>
                    <span className="min-w-0">{label}</span>
                  </dt>
                  <dd className="shrink-0 font-bold tabular-nums text-stone-950">{count}</dd>
                </div>
              ))}
            </dl>
            {(expectedCrates.size > 0 || expectedBottles.size > 0) && (
              <details className="mt-1 text-xs">
                <summary className="min-h-11 cursor-pointer py-3 font-semibold text-emerald-900">See return types</summary>
                <ul className="mt-2 space-y-1 text-stone-700">
                  {[...expectedCrates].filter(([, count]) => count > 0).map(([type, count]) => (
                    <li key={"crate-" + type}>{count} {crateName.get(type) ?? "Unknown"} {count === 1 ? "empty crate" : "empty crates"}</li>
                  ))}
                  {[...expectedBottles].filter(([, count]) => count > 0).map(([type, count]) => (
                    <li key={"bottle-" + type}>{count} {type} {count === 1 ? "empty bottle" : "empty bottles"}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
        <div role="group" aria-label="Empties returned" className="grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            aria-pressed={exactConfirmed}
            className={"flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left disabled:opacity-60 " + (exactConfirmed ? "border-emerald-800 bg-emerald-50 text-emerald-950" : "border-stone-200 bg-white text-stone-900 hover:border-emerald-300")}
            disabled={!expected || hasFieldErrors}
            onClick={() => {
              if (!expected) return;
              setExtraCrates([]);
              setExtraBottles([]);
              update({
                ...(quickRetailSale ? { step: "payment" as const } : {}),
                optionalDepositKey: undefined,
                oweEmptiesKey: undefined,
                extraEmpties: undefined,
                emptiesV2: {
                  ...state,
                  mode: "exact",
                  nothingReturned: undefined,
                  confirmedAllReturned: allReturnedConfirmationKey(draft, expected),
                  decisions: [],
                  returnedCrates: {},
                  returnedBottles: {},
                },
              });
            }}
          >
            <span>
              <strong className="block text-base">All returned</strong>
            </span>
            <span className={"flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 " + (exactConfirmed ? "border-emerald-800 bg-emerald-800 text-white" : "border-stone-400")} aria-hidden="true">
              {exactConfirmed && <SaleIcon name="check" className="h-4 w-4" />}
            </span>
          </button>
          {(totalExpectedBottles > 0 || totalExpectedCrates > 0) && (
            <button
              type="button"
              disabled={!expected}
              aria-pressed={noneSelected}
              className={"flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left disabled:opacity-60 " +
                (noneSelected ? "border-emerald-800 bg-emerald-50 text-emerald-950" : "border-stone-200 bg-white text-stone-900 hover:border-emerald-300")}
              onClick={() => {
                if (!expected) return;
                setExtraCrates([]);
                setExtraBottles([]);
                setChoiceError("");
                update({ emptiesV2: nothingReturnedState(state), extraEmpties: undefined });
              }}
            >
              <span className="min-w-0">
                <strong className="block text-base">Nothing returned</strong>
              </span>
              <span className={"flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 " + (noneSelected ? "border-emerald-800 bg-emerald-800 text-white" : "border-stone-400")} aria-hidden="true">
                {noneSelected && <SaleIcon name="check" className="h-4 w-4" />}
              </span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={editReturns}
            className={"flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left " + (editReturns ? "border-emerald-800 bg-emerald-50 text-emerald-950" : "border-stone-200 bg-white text-stone-900 hover:border-emerald-300")}
            onClick={useActualReturns}
          >
            <span>
              <strong className="block text-base">Something different</strong>
            </span>
            <span className={"flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 " + (editReturns ? "border-emerald-800 bg-emerald-800 text-white" : "border-stone-400")} aria-hidden="true">
              {editReturns && <SaleIcon name="check" className="h-4 w-4" />}
            </span>
          </button>
        </div>
      {carryCrateStock!==undefined && <div className="space-y-2">
        <CheckoutBareCratePicker purpose="carry" stock={carryCrateStock}
          selected={draft.bareCrates} onChange={bareCrates=>update({bareCrates})}/>
        {!!draft.bareCrates?.length && <p role="status" className="text-sm font-semibold">
          Crates the customer owes: {draft.bareCrates.reduce((sum,row)=>sum+row.quantity,0)}.
        </p>}
        {(draft.bareCrates !== undefined || draft.issuedCrate !== undefined) &&
          (rawUnmatchedCrateTypes.length > 0 || rawUnmatchedBottleTypes.length > 0 || (draft.extraEmpties?.length ?? 0) > 0) && (
          <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-950">
            You can’t record a crate taken and an old empty returned in one sale yet. Record the old return on the customer page.
          </p>
        )}
      </div>}
        {!editReturns && depositPanel}
        {state.mode === "exact" && !exactConfirmed && (
          <p role="status" className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
            <SaleIcon name="shield" className="h-4 w-4 shrink-0" />
            Tap “All returned” to confirm.
          </p>
        )}
      </section>

      {draft.lines.some((line) => line.quantity.crates > 0) && (
        <details className="rounded-xl border border-stone-200 bg-white p-3 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-stone-800">
            Did any drinks leave without their plastic crates?
          </summary>
          <p className="mt-2 text-sm text-stone-600">
            Usually a customer takes the plastic crate with a whole-crate purchase. Only change this if the customer took the bottles without the crate.
          </p>
          <div className="mt-4 space-y-4">
            {draft.lines
              .filter((line) => line.quantity.crates > 0)
              .map((line) => (
                <div key={line.productId}>
                  <label htmlFor={`crates-taken-${line.productId}`}>
                    {productName.get(line.productId) ?? "Drink"} · physical
                    crates taken
                  </label>
                  <input
                    id={`crates-taken-${line.productId}`}
                      onFocus={selectDefaultZero}
                      onClick={selectDefaultZero}
                    className="mt-2"
                    inputMode="numeric"
                    pattern="[0-9]+"
                    value={
                      state.cratesTaken[line.productId] ??
                      String(line.quantity.crates)
                    }
                    aria-invalid={Boolean(cratesTakenErrors[line.productId])}
                    aria-describedby={
                      cratesTakenErrors[line.productId]
                        ? `crates-taken-${line.productId}-error`
                        : undefined
                    }
                    onChange={(event) =>
                      update({
                        emptiesV2: {
                          ...state,
                          confirmedAllReturned: null,
                          cratesTaken: {
                            ...state.cratesTaken,
                            [line.productId]: event.target.value,
                          },
                        },
                      })
                    }
                  />
                  {cratesTakenErrors[line.productId] && (
                    <p
                      id={`crates-taken-${line.productId}-error`}
                      role="alert"
                      className="mt-2 text-sm text-red-800"
                    >
                      {cratesTakenErrors[line.productId]}
                    </p>
                  )}
                  <span className="mt-1 block text-sm text-stone-600">
                    Whole crates sold: {line.quantity.crates}. Enter 0 when the
                    bottles leave without a crate.
                  </span>
                </div>
              ))}
          </div>
        </details>
      )}

      {editReturns && (
        <section aria-labelledby="returned-quantity-heading" className="space-y-4">
          <div>
            <h3 id="returned-quantity-heading" className="text-lg font-bold text-stone-950">Count what came back</h3>
            <p className="mt-1 text-sm leading-5 text-stone-600">
              {expectedCrateIds.size > 0 ? "Check the counts. Use 0 if none came back." : "Enter how many came back."}
            </p>
          </div>
          {visibleBulkGroups.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-bold text-stone-950">Large empty returns · count complete sets first</p>
              {visibleBulkGroups.map((group) => (
                <BulkEmptyReturnGroup
                  key={group.crateTypeId}
                  group={group}
                  returnedCrates={state.returnedCrates[group.crateTypeId] ?? "0"}
                  returnedBottles={state.returnedBottles[group.bottleType] ?? "0"}
                  onChange={({ crates, bottles }) => update({
                    emptiesV2: {
                      ...state,
                      returnedCrates: { ...state.returnedCrates, [group.crateTypeId]: crates },
                      returnedBottles: { ...state.returnedBottles, [group.bottleType]: bottles },
                    },
                  })}
                />
              ))}
            </div>
          )}
          {visibleCrateIds.size > bulkCrateIds.size && (
            <div className="space-y-2">
              <h4 className="flex items-center gap-2 text-sm font-bold text-stone-900"><CustomerIcon name="crate" className="size-4 text-stone-600" /> Empty crates</h4>
              {catalog.crateTypes.filter((crate) => visibleCrateIds.has(crate.id) && !bulkCrateIds.has(crate.id)).map((crate) => (
                <EmptyQuantityRow
                  key={crate.id}
                  id={`returned-crate-${crate.id}`}
                  name={`${crate.name} empty crates`}
                  label={crate.name}
                  detail={crate.pocket_count ? `${crate.pocket_count} pockets` : undefined}
                  expected={expectedCrates.get(crate.id) ?? 0}
                  value={state.returnedCrates[crate.id] ?? "0"}
                  error={returnedCrateErrors[crate.id]}
                  onChange={(value) => update({ emptiesV2: { ...state, returnedCrates: { ...state.returnedCrates, [crate.id]: value } } })}
                />
              ))}
            </div>
          )}
          {visibleBottleTypes.size > bulkBottleTypes.size && (
            <div className="space-y-2">
              <h4 className="flex items-center gap-2 text-sm font-bold text-stone-900"><CustomerIcon name="bottle" className="size-4 text-stone-600" /> Empty bottles</h4>
              {bottleTypes.filter((type) => visibleBottleTypes.has(type) && !bulkBottleTypes.has(type)).map((bottleType) => (
                <EmptyQuantityRow
                  key={bottleType}
                  id={`returned-bottle-${bottleTypes.indexOf(bottleType)}`}
                  name={`Empty bottles · ${bottleType}`}
                  label={bottleType}
                  expected={expectedBottles.get(bottleType) ?? 0}
                  value={state.returnedBottles[bottleType] ?? "0"}
                  error={returnedBottleErrors[bottleType]}
                  onChange={(value) => update({ emptiesV2: { ...state, returnedBottles: { ...state.returnedBottles, [bottleType]: value } } })}
                />
              ))}
            </div>
          )}
          {(otherCrates.length > 0 || otherBottles.length > 0) && (
            <details className="group rounded-xl border border-stone-200 bg-white px-3 sm:px-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-stone-900 [&::-webkit-details-marker]:hidden">
                <SaleIcon name="plus" className="size-4 text-stone-600" />
                Add a different type
                <CustomerIcon name="chevron" className="ml-auto size-4 text-stone-600 group-open:rotate-90" />
              </summary>
              <div className="grid gap-3 border-t border-stone-200 py-3 sm:grid-cols-2">
                {otherCrates.length > 0 && (
                  <label htmlFor="other-returned-crate" className="text-sm font-semibold text-stone-800">
                    Empty crate
                    <select
                      aria-label="Different empty crate type"
                      id="other-returned-crate"
                      className="mt-2"
                      value=""
                      onChange={(event) => {
                        if (event.target.value) setExtraCrates((current) => [...new Set([...current, event.target.value])]);
                      }}
                    >
                      <option value="">Choose crate type</option>
                      {otherCrates.map((crate) => <option key={crate.id} value={crate.id}>{crate.name}{crate.pocket_count ? ` · ${crate.pocket_count} pockets` : ""}</option>)}
                    </select>
                  </label>
                )}
                {otherBottles.length > 0 && (
                  <label htmlFor="other-returned-bottle" className="text-sm font-semibold text-stone-800">
                    Empty bottle
                    <select
                      aria-label="Different empty bottle type"
                      id="other-returned-bottle"
                      className="mt-2"
                      value=""
                      onChange={(event) => {
                        if (event.target.value) setExtraBottles((current) => [...new Set([...current, event.target.value])]);
                      }}
                    >
                      <option value="">Choose bottle type</option>
                      {otherBottles.map((type) => <option key={type} value={type}>{type}</option>)}
                    </select>
                  </label>
                )}
              </div>
              <p className="pb-2 text-xs text-stone-600">
                Then enter its count above.
              </p>
            </details>
          )}
        </section>
      )}

      {state.mode === "actual" && (
        <div className="space-y-3">
          {result && (shortages.length > 0 || actualHasException) && (
            <section aria-live="polite" className="rounded-xl border border-amber-200 bg-amber-50 p-3 sm:p-4">
              <h3 className={"flex items-center gap-2 font-bold " + (shortages.length > 0 ? "text-amber-950" : "text-emerald-950")}>
                <CustomerIcon name={shortages.length > 0 ? "attention" : "check"} className="size-4 shrink-0" />
                {shortages.length > 0 ? "Still owed on this sale" : "All expected empties accounted for"}
              </h3>
              {shortages.length > 0 ? (
                <ul className="mt-2 space-y-1 text-sm text-amber-950">
                  {shortages.map((line) => (
                    <li key={line.productId}>{missingEmptiesMessage(line, productName.get(line.productId) ?? "Drink")}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-emerald-950">No new empty crates or empty bottles owed from this sale.</p>
              )}
              <p className="mt-2 text-xs text-stone-700">Balances update when you save the sale.</p>
            </section>
          )}

          {simpleBottleReturn && (
            <section aria-label="Different empty bottle returned" className="rounded-xl border border-amber-200 bg-white p-4">
              <h3 className="text-base font-bold text-stone-950">Different empty bottle received</h3>
              <p className="mt-2 text-sm leading-5 text-stone-700">
                {simpleBottleReturn.quantity} {simpleBottleReturn.returnedType} {simpleBottleReturn.quantity === 1 ? "empty bottle" : "empty bottles"} came back instead of {simpleBottleReturn.expectedType} for {productName.get(simpleBottleReturn.productId)}.
              </p>
              <p className="mt-3 text-sm font-bold">What did you do with {simpleBottleReturn.quantity === 1 ? "it" : "them"}?</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <button type="button" className="secondary min-h-14 w-full text-sm" onClick={() => decideSimpleBottleReturn("hold")}>
                  Kept aside · Correct type still owed
                </button>
                <button type="button" className="secondary min-h-14 w-full text-sm" onClick={() => decideSimpleBottleReturn("accept")}>
                  Accepted instead · Reduces empty bottles still owed
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-stone-600">Kept aside stays out of empty stock. Accepted instead adds the returned type to empty stock when you save.</p>
              {choiceError && <p role="alert" className="mt-2 text-sm text-red-800">{choiceError}</p>}
            </section>
          )}

          {result && !simpleBottleReturn && decisionHasUnmatched && (
            <section aria-labelledby="different-return-heading" className="space-y-3 rounded-xl border border-amber-200 bg-white p-4">
              <div>
                <h3 id="different-return-heading" className="text-lg font-bold text-stone-950">Different empties need a decision</h3>
                <p className="mt-1 text-sm leading-5 text-stone-600">
                  A different empty crate or empty bottle will not automatically clear what the customer owes.
                </p>
              </div>
              {unmatchedCrateTypes.length > 0 && unmatchedBottleTypes.length > 0 && (
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Type of different empties">
                  {(["crate", "bottle"] as const).map((kind) => (
                    <button key={kind} type="button" className={decisionKind === kind ? "primary min-h-12" : "secondary min-h-12"}
                      aria-pressed={decisionKind === kind}
                      onClick={() => setChoice({ productId: "", kind, returnedType: "", quantity: "", decision: "hold" })}>
                      {kind === "crate" ? "Empty crates" : "Empty bottles"}
                    </button>
                  ))}
                </div>
              )}
              {missingForChoice.length > 0 ? (
                <>
                  {simpleDecisionPair ? (
                    <p className="rounded-lg bg-stone-50 px-3 py-3 text-sm leading-6 text-stone-800">
                      <strong>{wrongQuantity} {decisionKind === "crate" ? "empty crates" : "empty bottles"} of {decisionKind === "crate" ? crateName.get(chosenWrongType) ?? chosenWrongType : chosenWrongType}</strong> came back.
                      {" "}For this sale, <strong>{missingQuantity} {decisionKind === "crate" ? "empty crates" : "empty bottles"} of {productName.get(chosenMissing?.productId ?? "") ?? "the drink"}</strong> are still owed.
                      {" "}Choose what to do with {suggestedQuantity} of the different empties.
                      <button type="button" className="mt-2 block text-sm font-semibold text-emerald-900 underline underline-offset-2" onClick={() => setShowAdvancedDecision(true)}>
                        Use fewer? Change the quantity
                      </button>
                    </p>
                  ) : (<>
                  <label className="block text-sm font-semibold text-stone-800">
                    Which drink still has {decisionKind === "crate" ? "empty crates" : "empty bottles"} missing?
                    <select className="mt-1.5" value={chosenMissing?.productId ?? ""}
                      onChange={(event) => setChoice({ ...choice, kind: decisionKind, productId: event.target.value, returnedType: chosenWrongType, quantity: "" })}>
                      {missingForChoice.map((line) => (
                        <option key={line.productId} value={line.productId}>{productName.get(line.productId) ?? "Drink"} · {decisionKind === "crate" ? line.cratesOwed : line.bottlesOwed} still owed</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm font-semibold text-stone-800">
                    What different type came back?
                    <select className="mt-1.5" value={chosenWrongType}
                      onChange={(event) => setChoice({ ...choice, kind: decisionKind, productId: chosenMissing?.productId ?? "", returnedType: event.target.value, quantity: "" })}>
                      {availableWrongTypes.map(([type, quantity]) => (
                        <option key={type} value={type}>
                          {decisionKind === "crate" ? crateName.get(type) ?? type : type} · {quantity} available
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm font-semibold text-stone-800">
                    How many {decisionKind === "crate" ? "empty crates" : "empty bottles"} does this affect?
                    <input className="mt-1.5" inputMode="numeric" pattern="[0-9]+"
                      value={chosenDecisionQuantity} onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => setChoice({ ...choice, kind: decisionKind, productId: chosenMissing?.productId ?? "", returnedType: chosenWrongType, quantity: event.target.value })}/>
                    <span className="mt-1 block text-xs font-normal text-stone-600">Suggested: {suggestedQuantity} · change if fewer were involved.</span>
                  </label>
                  </>)}
                  <fieldset>
                    <legend className="text-sm font-bold text-stone-900">What happened to the different empties?</legend>
                    <div className="mt-2 grid gap-2">
                      {(["hold", "accept"] as const).map((decision) => (
                        <button key={decision} type="button"
                          className={"min-h-12 rounded-lg border-2 p-3 text-left text-sm " + (choice.decision === decision ? "border-emerald-800 bg-emerald-50 font-semibold text-emerald-950" : "border-stone-200 bg-white text-stone-800")}
                          aria-pressed={choice.decision === decision}
                          onClick={() => setChoice({ ...choice, decision })}>
                          {decision === "hold"
                            ? "Kept aside · Customer still owes the correct type"
                            : "Accepted as replacement · Reduces empties owed"}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs leading-5 text-stone-600">Kept aside stays out of empty stock. Accepted instead adds the returned type to empty stock when you save.</p>
                  </fieldset>
                  {choiceError && <p role="alert" className="text-sm font-medium text-red-800">{choiceError}</p>}
                  <button type="button" className="primary w-full min-h-12" onClick={() => {
                    const nextChoice = {
                      productId: chosenMissing?.productId ?? "",
                      kind: decisionKind,
                      returnedType: chosenWrongType,
                      quantity: chosenDecisionQuantity,
                      decision: choice.decision,
                    };
                    const next = { ...state, decisions: [...(state.decisions ?? []), nextChoice] };
                    try {
                      matchSaleEmpties({ ...draft, emptiesV2: next }, catalog);
                      update({ emptiesV2: next });
                      setChoice({ productId: "", kind: "crate", returnedType: "", quantity: "", decision: "hold" });
                      setShowAdvancedDecision(false);
                      setChoiceError("");
                    } catch (cause) {
                      setChoiceError(cause instanceof Error ? cause.message : "Check this choice.");
                    }
                  }}>Record what happened</button>
                </>
              ) : (
                <div className="space-y-3">
                  {!canHandleExtraInline && (draft.bareCrates !== undefined || draft.issuedCrate !== undefined) ? (
                    <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-950">
                      Outgoing carry crates and extra or earlier empty returns can’t be saved together yet. Remove the carry crate above to handle this here, or leave the extra return out and record it from the customer’s page.
                    </p>
                  ) : (
                    <p className="text-sm leading-6 text-stone-700">
                      {canHandleExtraInline
                        ? "These extra empties are not owed in today’s sale. Apply them to eligible earlier debt or keep them separately on this sale."
                        : "These extra empties are not owed in today’s sale. Leave them out here, then record the earlier return from the customer’s page."}
                    </p>
                  )}
                  {canHandleExtraInline && olderBalanceState.loading && (
                    <p role="status" className="text-sm text-stone-600">Checking earlier empties owed…</p>
                  )}
                  {canHandleExtraInline && olderBalanceState.error && (
                    <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                      {olderBalanceState.error} You can still keep these separately or leave them out of this sale.
                    </p>
                  )}
                  {availableWrongTypes.map(([type, quantity]) => {
                    const label = decisionKind === "crate" ? crateName.get(type) ?? type : type;
                    const unit = decisionKind === "crate"
                      ? (quantity === 1 ? "empty crate" : "empty crates")
                      : (quantity === 1 ? "empty bottle" : "empty bottles");
                    const key = `${decisionKind}:${type}`;
                    const balance = olderBalanceByKey.get(balanceKey(decisionKind, type));
                    const eligible = balance ? eligibleOlderCreditUnits(balance) : 0;
                    const creditQty = Math.min(quantity, eligible);
                    const leftoverQty = quantity - creditQty;
                    const depositProtected = Boolean(balance && balance.outstanding > 0 && balance.reserved > 0);
                    return (
                      <div key={key} className="rounded-xl border border-stone-200 p-3 space-y-2.5">
                        <p className="font-semibold text-stone-900">{quantity} {label} {unit}</p>
                        {canHandleExtraInline && balance && (
                          <p className="text-xs text-stone-600">
                            Earlier owed: {balance.outstanding} · Eligible now: {eligible}
                            {depositProtected ? ` (${balance.reserved} protected by a deposit receipt)` : ""}
                          </p>
                        )}
                        {canHandleExtraInline && creditQty > 0 && balance && (
                          <button
                            type="button"
                            className="primary min-h-12 w-full"
                            onClick={() => {
                              const nextForPiece: CheckoutExtraEmptyDecision[] = [
                                {
                                  kind: decisionKind,
                                  type,
                                  quantity: creditQty,
                                  disposition: "older_debt",
                                  expectedOutstanding: balance.outstanding,
                                },
                                ...(leftoverQty > 0 ? [{
                                  kind: decisionKind,
                                  type,
                                  quantity: leftoverQty,
                                  disposition: "unallocated" as const,
                                }] : []),
                              ];
                              update({
                                extraEmpties: replaceExtraEmptyDecisionsForPiece(
                                  draft.extraEmpties,
                                  decisionKind,
                                  type,
                                  nextForPiece,
                                ),
                              });
                              setSeparateConfirmation("");
                              setChoiceError("");
                            }}
                          >
                            {leftoverQty > 0
                              ? `Apply ${creditQty} to earlier debt · keep ${leftoverQty} separately`
                              : `Apply ${creditQty} to earlier debt`}
                          </button>
                        )}
                        {canHandleExtraInline && (
                          <button
                            type="button"
                            className="secondary min-h-12 w-full"
                            onClick={() => {
                              update({
                                extraEmpties: replaceExtraEmptyDecisionsForPiece(
                                  draft.extraEmpties,
                                  decisionKind,
                                  type,
                                  [{ kind: decisionKind, type, quantity, disposition: "unallocated" }],
                                ),
                              });
                              setSeparateConfirmation("");
                              setChoiceError("");
                            }}
                          >
                            Keep separately (not added to stock)
                          </button>
                        )}
                        {separateConfirmation === key ? (
                          <div className="mt-2 space-y-3">
                            <p role="alert" className="text-sm text-amber-950">
                              This will remove the extra {decisionKind === "crate" ? "crate" : "bottle"} count from today&apos;s sale only. It will NOT record the earlier return or add it to stock. Record that return separately on the customer page.
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <button type="button" className="secondary min-h-12" onClick={() => setSeparateConfirmation("")}>Cancel</button>
                              <button type="button" className="primary min-h-12" onClick={() => {
                                try {
                                  update({
                                    emptiesV2: leaveUnrelatedEmptiesOutOfSale(draft, result!, decisionKind, type),
                                    extraEmpties: replaceExtraEmptyDecisionsForPiece(draft.extraEmpties, decisionKind, type, []).length
                                      ? replaceExtraEmptyDecisionsForPiece(draft.extraEmpties, decisionKind, type, [])
                                      : undefined,
                                  });
                                  setSeparateConfirmation("");
                                  setChoiceError("");
                                } catch (cause) {
                                  setChoiceError(cause instanceof Error ? cause.message : "Check the returned empties.");
                                }
                              }}>Confirm: leave out</button>
                            </div>
                          </div>
                        ) : (
                          <button type="button" className={canHandleExtraInline ? "quiet-link min-h-11 w-full text-center text-sm" : "secondary mt-1 min-h-12 w-full"} onClick={() => setSeparateConfirmation(key)}>
                            Leave out of this sale
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {choiceError && <p role="alert" className="text-sm text-red-800">{choiceError}</p>}
                </div>
              )}
            </section>
          )}

          {((state.decisions?.length ?? 0) > 0 || (draft.extraEmpties?.length ?? 0) > 0) && (
            <section className="rounded-xl border border-stone-200 bg-stone-50 p-3">
              <h3 className="text-sm font-bold text-stone-950">Your decisions</h3>
              <ul className="mt-2 space-y-2">
                {(state.decisions ?? []).map((entry, index) => (
                  <li key={`line-${index}`} className="flex items-start justify-between gap-2 text-sm text-stone-700">
                    <span className="min-w-0">
                      {entry.quantity} {entry.kind === "crate" ? crateName.get(entry.returnedType) ?? entry.returnedType : entry.returnedType} {entry.kind === "crate" ? "empty crates" : "empty bottles"}
                      {entry.decision === "hold" ? " kept separately · not added to stock; correct type still owed" : " accepted instead · returned type will go into empty stock when saved; reduces empties owed today"}
                    </span>
                    <button type="button" className="shrink-0 rounded-lg border border-stone-300 bg-white px-3 py-2 font-semibold text-emerald-900"
                      onClick={() => update({ emptiesV2: { ...state, decisions: state.decisions?.filter((_, i) => i !== index) } })}>
                      Undo
                    </button>
                  </li>
                ))}
                {(draft.extraEmpties ?? []).map((entry, index) => (
                  <li key={`extra-${index}`} className="flex items-start justify-between gap-2 text-sm text-stone-700">
                    <span className="min-w-0">{formatExtraEmptyDecision(entry, crateName)}</span>
                    <button type="button" className="shrink-0 rounded-lg border border-stone-300 bg-white px-3 py-2 font-semibold text-emerald-900"
                      onClick={() => {
                        const next = (draft.extraEmpties ?? []).filter((_, i) => i !== index);
                        update({ extraEmpties: next.length > 0 ? next : undefined });
                      }}>
                      Undo
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {editReturns && depositPanel}

      {result && state.mode === "actual" && actualHasException && (crateIssues.length > 0 || result.swaps.length > 0 || unresolvedExtraEmpties || depositBlocked) && (
        <details
          open={depositBlocked}
          className="rounded-lg border border-stone-200 bg-white p-4"
        >
          <summary className="cursor-pointer py-1 font-semibold text-emerald-900">
            {depositBlocked && returnVerified ? "Return details · Deposit requires attention" : "See detailed empty-return breakdown"}
          </summary>

          {result.swaps.map((swap) => (
            <p key={`${swap.owedCrateTypeId}:${swap.returnedCrateTypeId}`}>
              {swap.quantity}{" "}
              {crateName.get(swap.returnedCrateTypeId) ?? "returned empty crate"}{" "}
              {swap.quantity === 1 ? "empty crate" : "empty crates"} accepted for{" "}
              {crateName.get(swap.owedCrateTypeId) ?? "the expected empty crate"}.
            </p>
          ))}

          {!shortages.length ? (
            <p className="mt-2 text-emerald-900">
              No additional missing empties from this sale.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {shortages.map((line) => (
                <p key={line.productId}>
                  {missingEmptiesMessage(
                    line,
                    productName.get(line.productId) ?? "Drink",
                  )}
                </p>
              ))}
            </div>
          )}

          {crateIssues.length > 0 && (
            <div className="mt-4 space-y-2">
              <p className="font-medium">Different empty crates to check</p>
              {crateIssues.map((issue) => {
                const returnedName =
                  crateName.get(issue.returnedCrateTypeId) ?? "Returned empty crate";
                const owedName = issue.owedCrateTypeId
                  ? (crateName.get(issue.owedCrateTypeId) ??
                    "the expected empty crate")
                  : null;
                if (issue.reason === "not_allowed" && owedName)
                  return (
                    <p
                      role="alert"
                      className="text-amber-900"
                      key={issue.returnedCrateTypeId}
                    >
                      {returnedName} has not been accepted for {owedName}.
                      Choose above whether to accept or hold it.
                    </p>
                  );
                if (issue.reason === "incomplete_allowed_swap" && owedName)
                  return (
                    <p
                      role="alert"
                      className="text-amber-900"
                      key={issue.returnedCrateTypeId}
                    >
                      {returnedName} can replace {owedName} only when complete.{" "}
                      {issue.matchingBottlesReturned ?? 0} of{" "}
                      {issue.matchingBottlesNeeded ?? 0} matching empty bottles came
                      back.
                    </p>
                  );
                return (
                  <p className="text-stone-700" key={issue.returnedCrateTypeId}>
                    {issue.quantity} {issue.quantity === 1 ? "empty crate" : "empty crates"}{" "}
                    of {returnedName} came back, but{" "}
                    {issue.quantity === 1 ? "it did" : "they did"} not settle an
                    empty crate in this sale.
                  </p>
                );
              })}
            </div>
          )}

          {Object.keys(result.unmatchedBottles).length > 0 && (
            <div className="mt-4">
              <p className="font-medium">Other empty bottles that came back</p>
              {Object.entries(result.unmatchedBottles).map(
                ([type, quantity]) => (
                  <p key={type}>
                    {type} · {quantity}
                  </p>
                ),
              )}
            </div>
          )}

          {unresolvedExtraEmpties && <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-amber-950">{canHandleExtraInline ? "Some extra empties still need a decision above before payment." : "Some different empties still need attention above. When they belong to another sale, choose “Leave out of this sale” instead of applying them here."}</p>}
          {depositBlocked && !describeDepositIssue && missingDepositSetup.length > 0 && (
            <div
              role="alert"
              className="mt-4 border-l-4 border-amber-700 pl-3 text-amber-950"
            >
              <p className="font-semibold">Deposit setup is incomplete.</p>
              {missingDepositSetup.map((issue) => (
                <p className="mt-1" key={issue.key}>
                  {issue.message}
                </p>
              ))}
              {businessId ? (
                <p className="mt-2 text-sm text-stone-700">
                  Check this depot&apos;s deposit prices before collecting payment.
                </p>
              ) : (
                <Link
                  href="/empties-rules"
                  className="quiet-link mt-2 inline-block"
                >
                  Set deposit prices
                </Link>
              )}
            </div>
          )}
          {depositBlocked && !describeDepositIssue && missingDepositSetup.length === 0 && (
            <p role="alert" className="mt-4 text-amber-900">
              This customer requires a deposit for the missing empty crates or empty bottles. The
              prices are configured, but collecting the refundable deposit in
              this sale is not enabled yet.
            </p>
          )}
        </details>
      )}

      {state.mode === "actual" && !actualHasException && !hasFieldErrors && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">
          These numbers still match what was expected. If everything came back correctly, choose “All returned” above.
        </p>
      )}

      {result && unresolvedExtraEmpties && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">
          Resolve the different {unmatchedCrateTypes.length ? "empty crates" : "empty bottles"} above before payment. Your sale is still saved as a draft.
        </p>
      )}
      {scopedDepositIssue && returnVerified && !showDepositHere && <section role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-amber-950">
        <p className="text-sm font-extrabold">Check the deposit before taking payment</p>
        <p className="text-sm leading-5">{scopedDepositIssue.message}</p>
        {businessId && scopedDepositIssue.canOpenPrices && <Link href={`/businesses/${businessId}/deposit-prices`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-bold text-[#104e3a] no-underline">Open deposit prices <SaleIcon name="arrow" className="size-4"/></Link>}
        {scopedDepositIssue.canOpenPrices && refreshDepositPrices && <button type="button" onClick={refreshDepositPrices} className="ml-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-bold">Refresh prices</button>}
      </section>}
      <div className="sale-sticky-actions sticky z-10 -mx-4 space-y-2 border-t border-stone-200 bg-background px-4 py-2 sm:mx-0 sm:px-0">
        {(hasFieldErrors || error) && <SaleFeedback id="sale-empty-return-error" title="Check empty returns">
          <p>{hasFieldErrors ? "Check the highlighted fields. Everything you entered is still here." : error}</p>
        </SaleFeedback>}
        <div className="flex items-center gap-2">
        <button
          type="button"
          className="secondary min-h-12 shrink-0 px-4"
          onClick={onBack}
        >
          Back
        </button>
        {!oweOffer && (depositAmount === null || oneOffOffer) && <button
          type="button"
          className="primary min-w-0 flex-1"
          disabled={!canEnterPayment}
          aria-describedby={hasFieldErrors || error ? "sale-empty-return-error" : undefined}
          onClick={() => startPayment()}
        >
          {oneOffOffer ? "Continue without deposit" : "Next: Enter payment"}
        </button>}
        </div>
      </div>
    </>
  );
}
