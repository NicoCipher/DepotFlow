"use server";

import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export type ReturnCommand = {
  businessId: string;
  customerId: string;
  saleId: string;
  productId: string;
  requestId: string;
  parts: {kind: string; crates: number; bottles: number; expectedCrates: number; expectedBottles: number}[];
};

export type RecordedReturn = {cratesStillOwed: number; bottlesStillOwed: number; refundDue: number};

export async function recordCustomerDepositReturn(command: ReturnCommand, expectedActor: string):
  Promise<{state: "recorded"; result: RecordedReturn} | {state: "changed" | "unknown"}> {
  if (!command || ![command.businessId,command.customerId,command.saleId,command.productId,command.requestId].every(isUuid)
      || !Array.isArray(command.parts) || command.parts.length < 1 || command.parts.length > 2)
    return {state:"changed"};
  const client = await createClient();
  const auth = await client.auth.getUser();
  if (auth.error || auth.data.user?.id !== expectedActor) return {state:"unknown"};
  const { data, error } = await client.rpc("record_customer_deposit_return", {
    p_business_id: command.businessId, p_customer_id: command.customerId, p_sale_id: command.saleId,
    p_product_id: command.productId, p_request_id: command.requestId, p_parts: command.parts,
  });
  if (error) return {state: ["40001", "22023"].includes(error.code) ? "changed" : "unknown"};
  if (!data || typeof data !== "object" || Array.isArray(data)) return {state:"unknown"};
  const {cratesStillOwed, bottlesStillOwed, refundDue} = data;
  if (typeof cratesStillOwed!=="number" || typeof bottlesStillOwed!=="number" || typeof refundDue!=="number" ||
      ![cratesStillOwed,bottlesStillOwed,refundDue].every(value=>Number.isSafeInteger(value) && value >= 0))
    return {state:"unknown"};
  return {state:"recorded",result:{cratesStillOwed,bottlesStillOwed,refundDue}};
}
