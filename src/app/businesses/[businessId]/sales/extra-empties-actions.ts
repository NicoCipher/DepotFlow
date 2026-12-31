"use server";

import {
  extraEmptiesReceiptMatchesExpected,
  parseCheckoutExtraEmptyPreview,
  parseCheckoutExtraEmptyReceipt,
  prepareReviewedExtraEmptiesPayload,
  type CheckoutExtraEmptyBalance,
} from "@/domain/checkout-extra-empties-draft";
import { LEGACY_BASKET_PRICE_VERSION } from "@/domain/exact-checkout-review";
import { isUuid } from "@/domain/ids";
import { cratesTakenFor, matchSaleEmpties } from "@/domain/sale-empties";
import type { SaleDraft } from "@/domain/sale-builder";
import { prepareSharedDepotSale, type ConfirmedDepotPayment } from "@/domain/shared-depot-checkout";
import { WALK_IN } from "@/domain/walk-in-sale";
import { loadDepotCheckoutCatalogue } from "@/lib/businesses/checkout-catalogue";
import { readExtraEmptiesCheckoutAvailability } from "@/lib/businesses/sales-availability";
import { createClient } from "@/lib/supabase/server";

type SharedScope = { businessId: string; sessionOwnerId: string };

async function authenticatedOwnerClient(scope: SharedScope) {
  if (!scope || !isUuid(scope.businessId) || !isUuid(scope.sessionOwnerId)) return null;
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || user?.id !== scope.sessionOwnerId) return null;
  return supabase;
}

/** Read-only pre-sale quote of eligible older empty balances (never a write token). */
export async function previewCheckoutOlderEmpties(
  scope: SharedScope,
  customerId: string,
  crateIds: string[],
  bottleTypes: string[],
): Promise<{ ok: true; balances: CheckoutExtraEmptyBalance[] } | { ok: false; message: string }> {
  try {
    if (!isUuid(customerId) || customerId === WALK_IN) {
      return { ok: false, message: "Choose a saved customer to check earlier empties owed." };
    }
    if (!Array.isArray(crateIds) || !Array.isArray(bottleTypes) || crateIds.length + bottleTypes.length > 100) {
      return { ok: false, message: "Check fewer empty types at once." };
    }
    const supabase = await authenticatedOwnerClient(scope);
    if (!supabase) return { ok: false, message: "Sign in to check earlier empties owed." };
    const available = await readExtraEmptiesCheckoutAvailability(supabase, scope.businessId);
    if (!available) return { ok: false, message: "Recording extra earlier empties during checkout is not enabled for this depot yet." };
    const { data, error } = await supabase.rpc("preview_checkout_older_empty_balances", {
      p_business_id: scope.businessId,
      p_customer_id: customerId,
      p_crate_ids: crateIds,
      p_bottle_types: bottleTypes,
    });
    if (error) return { ok: false, message: "Could not check earlier empties owed right now." };
    const balances = parseCheckoutExtraEmptyPreview(data, scope.businessId.toLowerCase(), customerId.toLowerCase());
    if (!balances) return { ok: false, message: "Earlier empties owed could not be verified." };
    return { ok: true, balances };
  } catch {
    return { ok: false, message: "Could not check earlier empties owed right now." };
  }
}

/** Atomic depot sale writer for checkouts with held/unallocated/older-debt extra empties.
 * Never falls back to an ordinary sale writer. */
export async function saveExtraEmptiesDepotSale(
  scope: SharedScope,
  requestId: string,
  draft: SaleDraft,
  confirmed: ConfirmedDepotPayment,
) {
  const reject = (message: string) => ({ error: message, code: "sale_not_saved" as const });
  const uncertain = (message: string) => ({ error: message, code: "save_uncertain" as const });

  if (!isUuid(requestId) || !draft?.extraEmpties || draft.extraEmpties.length === 0) {
    return reject("Review the extra empty crates and bottles before saving.");
  }
  if (draft.issuedCrate !== undefined || draft.bareCrates !== undefined || draft.customerId === WALK_IN) {
    return reject("Keep extra empty returns separate from walk-in sales and extra outgoing crates.");
  }

  let prepared: ReturnType<typeof prepareSharedDepotSale>;
  try {
    prepared = prepareSharedDepotSale(
      scope,
      requestId,
      draft,
      { ...confirmed, exactPriceVersion: confirmed?.exactPriceVersion ?? LEGACY_BASKET_PRICE_VERSION },
      confirmed?.exactPricing === true,
      false,
      false,
      false,
    );
  } catch (cause) {
    return reject(cause instanceof Error ? cause.message : "Review the sale again before saving.");
  }

  const supabase = await authenticatedOwnerClient(scope);
  if (!supabase) return uncertain("Sign in again and check whether this sale saved.");
  const available = await readExtraEmptiesCheckoutAvailability(supabase, scope.businessId);
  if (!available) {
    return reject("Recording extra earlier empties during checkout is not enabled for this depot yet.");
  }

  // Re-load authoritative catalogue and older empty balances on the server.
  const checkout = await loadDepotCheckoutCatalogue(supabase, scope.businessId);
  if (checkout.kind === "unavailable") {
    return reject("Could not check current drinks and prices. Your draft is still here.");
  }
  const crateIds = draft.extraEmpties.filter(d => d.kind === "crate").map(d => d.type);
  const bottleTypes = draft.extraEmpties.filter(d => d.kind === "bottle").map(d => d.type);
  const preview = await previewCheckoutOlderEmpties(scope, prepared.customerId, crateIds, bottleTypes);
  if (!preview.ok) return reject(preview.message);

  let reviewed: ReturnType<typeof prepareReviewedExtraEmptiesPayload>;
  let empties: ReturnType<typeof matchSaleEmpties>;
  let rpcLines: Array<Record<string, unknown>>;
  try {
    empties = matchSaleEmpties(draft, checkout.catalog);
    reviewed = prepareReviewedExtraEmptiesPayload(
      { depotId: scope.businessId.toLowerCase(), customerId: prepared.customerId.toLowerCase() },
      draft,
      checkout.catalog,
      preview.balances,
    );
    const resolutions = new Map(empties.lines.map(line => [line.productId, line]));
    const submittedLines = new Map(prepared.lines.map(line => [line.productId, line]));
    // Hold decisions are already partitioned out of currentReturns into reviewed.held;
    // the ordinary writer validates emptyDecisions strictly against currentReturns.
    const acceptedDecisions = empties.decisions.filter(choice => choice.decision === "accept");
    rpcLines = draft.lines.map(line => {
      if (!line.reviewExpected) throw new Error("Review current prices and stock before saving.");
      const resolved = resolutions.get(line.productId);
      if (!resolved) throw new Error("Check the returned empties.");
      const submitted = submittedLines.get(line.productId);
      const lineAccepted = acceptedDecisions.filter(choice => choice.productId === line.productId);
      return {
        productId: line.productId,
        quantity: line.quantity,
        ...(confirmed?.exactPricing && submitted
          ? { mode: submitted.mode, priceVersion: submitted.priceVersion, quotedTotalKobo: submitted.quotedTotalKobo }
          : {}),
        cratesTaken: cratesTakenFor(draft, line),
        returnedCrates: resolved.cratesSettled,
        returnedBottles: resolved.bottlesSettled,
        ...(lineAccepted.length ? { emptyDecisions: lineAccepted } : {}),
        expected: line.reviewExpected,
      };
    });
  } catch (cause) {
    return reject(cause instanceof Error ? cause.message : "Earlier empties owed changed. Review the sale again.");
  }

  const split = prepared.tenders
    ? prepared.tenders.map(leg => ({ method: leg.method, amount: leg.amount }))
    : null;
  const paymentMethod = split ? "mixed" : (prepared.paid > 0 ? prepared.paymentMethod : "not_recorded");
  const { data, error } = await supabase.rpc("save_business_sale_with_extra_empties", {
    p_business_id: prepared.businessId,
    p_customer_id: prepared.customerId,
    p_request_id: prepared.requestId,
    p_business_date: prepared.businessDate,
    p_paid: prepared.paid,
    p_payment_method: paymentMethod,
    p_lines: rpcLines as unknown as import("@/types/database").Json,
    p_reviewed: reviewed as unknown as import("@/types/database").Json,
    p_tenders: split,
    p_opening: prepared.previous ? prepared.previous.opening : null,
    p_old_amount: prepared.previous ? prepared.previous.amount : null,
    p_old_method: prepared.previous ? prepared.previous.method : null,
    p_revision: prepared.deposit ? prepared.deposit.revision : null,
    p_deposit_amount: prepared.deposit ? prepared.deposit.amount : null,
    p_deposit_method: prepared.deposit ? prepared.deposit.method : null,
  });

  if (error) {
    if (error.code === "22023" || error.code === "40001") {
      return reject(error.message || "Earlier empties owed or sale details changed. Review the sale again.");
    }
    if (error.code === "42501") {
      return reject("Extra empty returns are not enabled for this depot.");
    }
    return uncertain("DepotFlow could not confirm whether this sale saved. Check its status before trying again.");
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return uncertain("DepotFlow could not confirm the saved receipt. Check its status before trying again.");
  }
  const reply = data as Record<string, unknown>;
  const saleId = typeof reply.id === "string" && isUuid(reply.id) ? reply.id : null;
  const receipt = parseCheckoutExtraEmptyReceipt(reply.extraEmptyDisposition);
  if (!saleId || !receipt || !extraEmptiesReceiptMatchesExpected(reviewed, receipt)) {
    return uncertain("DepotFlow could not verify the extra empty return receipt. Check its status before trying again.");
  }
  return { recovered: { saleId, newlySaved: true } } as const;
}

/** Status-only recovery check for an interrupted extra-empties checkout. */
export async function recoverExtraEmptiesDepotSale(
  scope: SharedScope,
  requestId: string,
  draft: SaleDraft,
) {
  const uncertain = {
    error: "Could not confirm this sale and its extra empty returns yet. Don’t enter it again.",
    code: "save_uncertain" as const,
  };
  if (!isUuid(requestId) || !draft?.extraEmpties || draft.extraEmpties.length === 0) return uncertain;
  try {
    const supabase = await authenticatedOwnerClient(scope);
    if (!supabase) return uncertain;
    const { data, error } = await supabase.rpc("check_business_extra_empties_sale_request", {
      p_business_id: scope.businessId,
      p_request_id: requestId,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return uncertain;
    const reply = data as Record<string, unknown>;
    if (reply.status === "closed") {
      return {
        error: "This sale wasn’t saved. Your draft is still here. Review it before trying again.",
        code: "sale_not_saved" as const,
      };
    }
    if (reply.status !== "saved" || typeof reply.saleId !== "string" || !isUuid(reply.saleId)) {
      return uncertain;
    }
    const receipt = parseCheckoutExtraEmptyReceipt(reply.extraEmptyDisposition);
    if (!receipt) return uncertain;
    const receiptMatchesKeys = draft.extraEmpties.every(d =>
      receipt.some(r =>
        r.kind === d.kind &&
        r.type === d.type &&
        r.disposition === d.disposition &&
        r.quantity === d.quantity &&
        (d.disposition !== "older_debt" || r.previousOwed === d.expectedOutstanding),
      ),
    );
    return receiptMatchesKeys
      ? { recovered: { saleId: reply.saleId } } as const
      : uncertain;
  } catch {
    return uncertain;
  }
}
