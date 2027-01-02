import { isUuid } from "./ids.ts";
import { parseCustomerRefundsDue, type RefundDue } from "./customer-refunds-due.ts";
import type { RefundPayment } from "../lib/depot/record-customer-refund-paid.ts";

export type RefundRecoveryScope = { actorId: string; businessId: string; customerId: string };
export type RefundRecovery = {version:1;actorId:string;command:RefundPayment;selection:RefundDue};

export const refundRecoveryKey = ({actorId,businessId,customerId}: RefundRecoveryScope) =>
  `depotflow:refund-payment:v1:${actorId}:${businessId}:${customerId}`;

function record(value:unknown):Record<string,unknown>|null {
  return value !== null && typeof value==="object" && !Array.isArray(value)
    ? value as Record<string,unknown> : null;
}

/** Browser storage is not authority to pay; it preserves one exact request for an explicit check. */
export function readRefundRecovery(value:unknown,scope:RefundRecoveryScope):RefundRecovery|null {
  const snapshot=record(value), command=record(snapshot?.command);
  if(!snapshot||snapshot.version!==1||snapshot.actorId!==scope.actorId||!isUuid(scope.actorId)||
    !command||command.businessId!==scope.businessId||command.customerId!==scope.customerId||
    !isUuid(scope.businessId)||!isUuid(scope.customerId)||typeof command.refundKey!=="string"||
    typeof command.requestId!=="string"||!isUuid(command.refundKey)||!isUuid(command.requestId)||
    typeof command.amount!=="number"||!Number.isSafeInteger(command.amount)||command.amount<=0||command.amount>2147483647||
    (command.method!=="cash"&&command.method!=="transfer")||typeof command.reference!=="string"||
    (command.method==="cash"?command.reference!=="":!(/^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$/.test(command.reference))))
    return null;
  const parsed=parseCustomerRefundsDue([snapshot.selection]),selection=parsed?.[0];
  if(!selection||selection.refundKey!==command.refundKey||selection.amount!==command.amount)return null;
  return {version:1,actorId:scope.actorId,selection,command:{businessId:scope.businessId,
    customerId:scope.customerId,refundKey:command.refundKey,requestId:command.requestId,
    amount:command.amount,method:command.method,reference:command.reference}};
}

export function decodeRefundRecovery(raw:string,scope:RefundRecoveryScope):RefundRecovery|null {
  try{return readRefundRecovery(JSON.parse(raw),scope);}catch{return null;}
}

export function sameRefundCommand(left:RefundPayment,right:RefundPayment):boolean {
  return left.businessId===right.businessId&&left.customerId===right.customerId&&left.refundKey===right.refundKey&&
    left.requestId===right.requestId&&left.amount===right.amount&&left.method===right.method&&left.reference===right.reference;
}
