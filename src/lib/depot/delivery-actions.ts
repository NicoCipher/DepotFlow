"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { readDeliveryAttempt, readDeliveryReceipt, plannedPurchaseProducts, reviewDelivery, type DeliveryEntry, type DeliveryLine, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { validateBusinessDate } from "@/domain/stock-count";
import { createClient } from "@/lib/supabase/server";
import { purchaseCatalogueChoices, purchaseOptionsLoader, purchaseProducts } from "@/lib/depot/stock-purchase-data";

export type DeliverySave =
  | { state: "saved"; receipt: DeliveryReceipt }
  | { state: "rejected" | "unconfirmed"; message: string };

export async function saveStockDelivery(
  businessId: string | null,
  ownerId: string,
  requestId: string,
  receivedOn: string,
  lines: DeliveryLine[],
): Promise<DeliverySave> {
  if ((businessId !== null && !isUuid(businessId)) || !isUuid(ownerId) || !isUuid(requestId) ||
      !Array.isArray(lines) || lines.length < 1 || lines.length > 50) {
    return { state: "rejected", message: "Reopen Receive stock and review the delivery." };
  }
  try {
    validateBusinessDate(receivedOn);
    if (receivedOn > businessDateInLagos()) throw new Error("Future date");
  } catch {
    return { state: "rejected", message: "Choose today or an earlier delivery date." };
  }
  const uncertain = { state: "unconfirmed", message: "Couldn’t confirm the save. Retry this same delivery to avoid adding stock twice." } as const;
  try {
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (user?.id !== ownerId) return { state: "unconfirmed", message: "Sign in again as the same owner, then retry this delivery." };
    const attempt = await db.rpc("stock_delivery_attempt", {
      p_business_id: businessId, p_request_id: requestId, p_received_on: receivedOn, p_lines: lines,
    });
    const prepared = readDeliveryAttempt(attempt.data);
    if (attempt.error || !prepared) return uncertain;
    if (!prepared.matches || prepared.requestId !== requestId) return {
      state: "unconfirmed", message: "Another purchase needs your attention. Reload this page to check it first.",
    };
    const { data, error } = prepared.receipt ? { data: prepared.receipt, error: null } :
      await db.rpc("commit_stock_delivery_attempt", { p_business_id: businessId, p_request_id: requestId });
    if (error) {
      if (error.code === "22023") {
        const cleared = await db.rpc("dismiss_stock_delivery_attempt", {
          p_business_id: businessId, p_request_id: requestId, p_expect_saved: false,
        });
        if (cleared.error || cleared.data !== true) return uncertain;
        return { state: "rejected", message: "The delivery can’t be saved as shown. Check the drink, quantity, cost and latest empty stock, then review again." };
      }
      if (error.code === "42501") return { state: "unconfirmed", message: "Receiving isn’t available right now. Keep this delivery open and retry when access is restored." };
      return uncertain;
    }
    const receipt = readDeliveryReceipt(data);
    if (!receipt || receipt.id !== requestId || receipt.receivedOn !== receivedOn ||
        receipt.lines.length !== lines.length ||
        receipt.lines.some(item => !lines.some(line => item.productId === line.product_id &&
          item.crates === line.crates && (item.looseBottles ?? 0) === (line.loose_bottles ?? 0) && (item.extraCratesOut ?? 0) === (line.extra_crates_out ?? 0) && (item.emptyBottlesOut ?? 0) === (line.empty_bottles_out ?? 0) &&
          (item.breweryReturnsOut ?? 0) === (line.brewery_returns_out ?? 0) &&
          (item.alternateCratesOut ?? 0) === (line.alternate_crates_out ?? 0) &&
          item.alternateCrateTypeId === line.alternate_crate_id &&
          (line.full_crates_out === undefined || item.fullCratesOut === line.full_crates_out) &&
          item.costPerCrate === line.cost_per_crate && item.returnable === line.expects_empties))) return uncertain;
    const prefix = businessId ? `/businesses/${businessId}` : "";
    revalidatePath(`${prefix}/stock`);
    revalidatePath(`${prefix}/stock/receive`);
    revalidatePath(`${prefix}/stock/empties`);
    return { state: "saved", receipt };
  } catch {
    return uncertain;
  }
}


export async function resumeStockPurchase(businessId: string | null, requestId: string): Promise<DeliverySave> {
  const fallback: DeliverySave = { state: "unconfirmed", message: "Couldn’t check the purchase. Try again without entering it twice." };
  if ((businessId !== null && !isUuid(businessId)) || !isUuid(requestId)) return fallback;
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("commit_stock_delivery_attempt",
      { p_business_id: businessId, p_request_id: requestId });
    const receipt = readDeliveryReceipt(data);
    if (error?.code === "22023") return { state: "rejected", message: "Stock changed. Discard this attempt and review the purchase again." };
    if (error || !receipt || receipt.id !== requestId) return fallback;
    const prefix = businessId ? `/businesses/${businessId}` : "";
    revalidatePath(`${prefix}/stock`);
    revalidatePath(`${prefix}/stock/receive`);
    revalidatePath(`${prefix}/stock/empties`);
    return { state: "saved", receipt };
  } catch { return fallback; }
}

export async function dismissStockPurchase(businessId: string | null, requestId: string, saved: boolean) {
  if ((businessId !== null && !isUuid(businessId)) || !isUuid(requestId)) return false;
  try {
    const db = await createClient();
    const r = await db.rpc("dismiss_stock_delivery_attempt",
      { p_business_id: businessId, p_request_id: requestId, p_expect_saved: saved });
    return !r.error && r.data === true;
  } catch { return false; }
}

export async function reviewStockPurchase(
  businessId: string | null, ownerId: string, entries: DeliveryEntry[], draftEmpties = false,
): Promise<{ draft: ReturnType<typeof reviewDelivery> } | { message: string }> {
  if ((businessId !== null && !isUuid(businessId)) || !isUuid(ownerId) ||
      !Array.isArray(entries) || typeof draftEmpties !== "boolean" || !entries.length || entries.length > 50 ||
      entries.some(entry => !entry || !isUuid(entry.productId) ||
        typeof entry.crates !== "string" || typeof entry.cost !== "string" ||
        (entry.fullCratesOut !== undefined && typeof entry.fullCratesOut !== "string") ||
        (entry.outCrates !== undefined && typeof entry.outCrates !== "string") ||
        (entry.outBottles !== undefined && typeof entry.outBottles !== "string") ||
        (entry.returnedOut !== undefined && typeof entry.returnedOut !== "string") ||
        (entry.swapOut !== undefined && typeof entry.swapOut !== "string"))) {
    return { message: "Check the drinks in this purchase." };
  }
  try {
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (user?.id !== ownerId) return { message: "Sign in again as the same owner to check empties." };
    const overview = await db.rpc("stock_delivery_overview", { p_business_id: businessId });
    const payload = overview.data;
    const scope = payload && typeof payload === "object" && !Array.isArray(payload) ? payload.businessId : null;
    if (overview.error || typeof scope !== "string" || (businessId && scope !== businessId)) {
      return { message: "Receiving isn’t available for this depot right now." };
    }
    const purchaseOptions = purchaseOptionsLoader(db, businessId);
    const products = await purchaseProducts(db, scope, payload && typeof payload === "object" && !Array.isArray(payload) ? payload.returnedCrateStock : undefined, businessId !== null, purchaseOptions);
    // The planned product ID is resolved server-side from published metadata.
    // Ordinary stocked carts don't pay for another catalogue request.
    const known = new Set(products.map(p => p.id));
    const planned = businessId && entries.some(entry => !known.has(entry.productId))
      ? plannedPurchaseProducts(await purchaseCatalogueChoices(db, businessId, purchaseOptions)) : [];
    return { draft: reviewDelivery(entries, [...products, ...planned], draftEmpties) };
  } catch (error) {
    return { message: error instanceof Error ? error.message : "Couldn’t check the purchase. Try again." };
  }
}
