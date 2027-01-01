"use server";

import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

type ReturnCommandBase = {
  businessId: string;
  customerId: string;
  saleId: string;
  requestId: string;
  parts: {kind: string; crates: number; bottles: number; expectedCrates: number; expectedBottles: number}[];
};
export type ReturnCommand = ReturnCommandBase & (
  {productId:string; componentKey?:undefined}
  | {productId:null; componentKey:string}
);

export type RecordedReturn = {cratesStillOwed: number; bottlesStillOwed: number; refundDue: number};

export async function recordCustomerDepositReturn(command: ReturnCommand, expectedActor: string):
  Promise<{state: "recorded"; result: RecordedReturn} | {state: "changed" | "unknown"}> {
  if (!command || ![command.businessId,command.customerId,command.saleId,command.requestId].every(isUuid)
      || !Array.isArray(command.parts) || command.parts.length < 1 || command.parts.length > 2)
    return {state:"changed"};
  const carrier=command.productId===null;
  if (carrier ? typeof command.componentKey!=="string" ||
      !/^carry:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:bare-crate$/.test(command.componentKey)
      || command.parts.length!==1 || command.parts[0]?.kind!=="bare-crate"
    : !isUuid(command.productId) || command.componentKey!==undefined) return {state:"changed"};
  const client = await createClient();
  const auth = await client.auth.getUser();
  if (auth.error || auth.data.user?.id !== expectedActor) return {state:"unknown"};
  const common={
    p_business_id:command.businessId,p_customer_id:command.customerId,p_sale_id:command.saleId,
    p_request_id:command.requestId,p_parts:command.parts,
  };
  const {data,error}=command.productId===null
    ? await client.rpc("record_customer_carrier_deposit_return",{...common,p_component_key:command.componentKey})
    : await client.rpc("record_customer_deposit_return",{...common,p_product_id:command.productId});
  if (error) return {state: ["40001", "22023"].includes(error.code) ? "changed" : "unknown"};
  if (!data || typeof data !== "object" || Array.isArray(data)) return {state:"unknown"};
  const {cratesStillOwed, bottlesStillOwed, refundDue} = data;
  if (typeof cratesStillOwed!=="number" || typeof bottlesStillOwed!=="number" || typeof refundDue!=="number" ||
      ![cratesStillOwed,bottlesStillOwed,refundDue].every(value=>Number.isSafeInteger(value) && value >= 0))
    return {state:"unknown"};
  return {state:"recorded",result:{cratesStillOwed,bottlesStillOwed,refundDue}};
}
