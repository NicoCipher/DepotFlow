import { checkoutDeposit, STANDARD_CARRY_DEPOSIT, type CheckoutDepositRates } from "./checkout-deposit.ts";
import { isUuid } from "./ids.ts";
import { readBareCrateLines } from "./depot-bare-crate-recovery.ts";
import { hasUnmatchedSaleEmpties, type EmptiesMatchResult } from "./sale-empties.ts";

type ChoiceInput = {
  enabled: boolean;
  businessId: string;
  draftId: string;
  customerId: string;
  businessDate: string;
  depositRequired: boolean;
  empties: EmptiesMatchResult;
  rates: CheckoutDepositRates | null;
  carry?: unknown;
  perPieceStandard?: boolean;
};

type Choice = { selectionKey: string; amount: number; revision: number };

// A one-off choice follows this exact sale and shortfall, not a customer's
// future purchases. The server must still quote against current depot rates.
export function optionalSaleDepositOffer(input: ChoiceInput): Choice | null {
  const { enabled, businessId, draftId, customerId, businessDate, depositRequired, empties, rates, carry, perPieceStandard } = input;
  const selected = carry===undefined?undefined:readBareCrateLines(carry);
  if (!enabled || depositRequired ||
      ![businessId, draftId, customerId].every(isUuid) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
      (!empties.hasShortage && !selected) || selected===null || hasUnmatchedSaleEmpties(empties) ||
      empties.lines.length > 100) return null;
  const quote = checkoutDeposit(true, empties, rates,perPieceStandard?STANDARD_CARRY_DEPOSIT:undefined,selected);
  if (quote.state !== "ready") return null;
  const shortfall = empties.lines.filter(line=>line.cratesOwed || line.bottlesOwed)
    .map(line=>[line.productId,line.crateTypeId,line.bottleType,line.cratesOwed,line.bottlesOwed]);
  const selectionKey = JSON.stringify([
    selected?"optional-sale-deposit-carry-v1":perPieceStandard?"optional-sale-deposit-return-v2":"optional-sale-deposit-v1", businessId, draftId, customerId, businessDate,
    quote.revision, quote.amount, shortfall,
    ...(selected?[selected]:[]),
  ]);
  return {selectionKey, amount:quote.amount, revision:quote.revision};
}

export function confirmOptionalSaleDeposit(current: Choice | null, selectionKey: string | null | undefined) {
  if (selectionKey === undefined) return {status:"not-chosen"} as const;
  if (!current || !selectionKey || current.selectionKey !== selectionKey) return {status:"recheck"} as const;
  return {status:"optional", amount:current.amount, revision:current.revision} as const;
}

export function optionalDepositPilotEnabled(businessId: unknown, configuredDepot: unknown): boolean {
  return typeof businessId === "string" && typeof configuredDepot === "string" &&
    isUuid(businessId) && isUuid(configuredDepot) && businessId === configuredDepot;
}

export function oweEmptiesForSaleOffer(input: Omit<ChoiceInput,"rates"|"depositRequired">) {
  const {enabled,businessId,draftId,customerId,businessDate,empties}=input;
  if (!enabled || ![businessId,draftId,customerId].every(isUuid) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
    !empties.hasShortage || empties.lines.length>100 || hasUnmatchedSaleEmpties(empties)) return null;
  const shortfall=empties.lines.filter(line=>line.cratesOwed||line.bottlesOwed)
    .map(line=>[line.productId,line.crateTypeId,line.bottleType,line.cratesOwed,line.bottlesOwed]);
  return JSON.stringify(["owe-empties-this-sale-v1",businessId,draftId,customerId,businessDate,shortfall]);
}
