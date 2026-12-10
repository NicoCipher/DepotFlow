"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { readDeliveryReceipt, type DeliveryLine, type DeliveryReceipt } from "@/domain/stock-deliveries";
import { validateBusinessDate } from "@/domain/stock-count";
import { createClient } from "@/lib/supabase/server";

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
    const { data, error } = await db.rpc("record_stock_delivery", {
      p_business_id: businessId, p_request_id: requestId, p_received_on: receivedOn, p_lines: lines,
    });
    if (error) {
      if (error.code === "22023") return { state: "rejected", message: "The delivery can’t be saved as shown. Check the drink, quantity, cost and latest empty stock, then review again." };
      if (error.code === "42501") return { state: "unconfirmed", message: "Receiving isn’t available right now. Keep this delivery open and retry when access is restored." };
      return uncertain;
    }
    const receipt = readDeliveryReceipt(data);
    if (!receipt || receipt.id !== requestId || receipt.receivedOn !== receivedOn ||
        receipt.lines.length !== lines.length ||
        receipt.lines.some(item => !lines.some(line => item.productId === line.product_id &&
          item.crates === line.crates && item.costPerCrate === line.cost_per_crate))) return uncertain;
    const prefix = businessId ? `/businesses/${businessId}` : "";
    revalidatePath(`${prefix}/stock`);
    revalidatePath(`${prefix}/stock/receive`);
    return { state: "saved", receipt };
  } catch {
    return uncertain;
  }
}
