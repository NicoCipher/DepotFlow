"use server";

import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

export type RefundPayment = {
  businessId: string; customerId: string; refundKey: string; requestId: string;
  amount: number; method: "cash" | "transfer"; reference: string;
};
export type RefundResult = {state:"recorded"|"already_recorded"; amount:number; method:"cash"|"transfer"}
  | {state:"check_details"|"unknown"};

export async function recordCustomerRefundPaid(command: RefundPayment, actorId: string): Promise<RefundResult> {
  if (!command || ![command.businessId,command.customerId,command.refundKey,command.requestId].every(isUuid)
      || !Number.isSafeInteger(command.amount) || command.amount <= 0
      || typeof command.reference !== "string" || command.reference.length > 80
      || (command.method !== "cash" && command.method !== "transfer"))
    return {state:"check_details"};
  const client = await createClient();
  const auth = await client.auth.getUser();
  if (auth.error || auth.data.user?.id !== actorId) return {state:"unknown"};
  const {error,data} = await client.rpc("record_customer_refund_paid",{
    p_business_id:command.businessId, p_customer_id:command.customerId, p_refund_key:command.refundKey,
    p_request_id:command.requestId, p_amount:command.amount, p_method:command.method,
    ...(command.method === "transfer" ? {p_transfer_reference:command.reference} : {}),
  });
  if (error) return {state:["22023","40001"].includes(error.code) ? "check_details" : "unknown"};
  if (!data || Array.isArray(data) || typeof data !== "object") return {state:"unknown"};
  const {state,amount,method}=data;
  if ((state!=="recorded" && state!=="already_recorded") || amount!==command.amount || (method!=="cash" && method!=="transfer"))
    return {state:"unknown"};
  return {state,amount,method};
}
