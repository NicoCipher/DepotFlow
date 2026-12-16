import { isUuid } from "./ids.ts";

/** These codes drive the original screen’s persisted request lock.
 * "Not saved" means the database fenced the request, not just that it
 * could not find a receipt while the request may still be committing. */
export function sharedCheckoutRecovery(result:
  | {kind:"saved";saleId:string}
  | {kind:"closed"|"unknown"|"unavailable"}
) {
  if(result.kind==="saved"&&isUuid(result.saleId))
    return {recovered:{saleId:result.saleId}} as const;
  if(result.kind==="closed")
    return {error:"This sale was not saved. The original request is closed and cannot save later.",code:"sale_not_saved"} as const;
  if(result.kind==="unknown") return {
    error:"No receipt was found for this attempt. Check again, or close the attempt if it still has not saved.",
    code:"save_uncertain", canCloseMissingRequest:true,
  } as const;
  return {error:"Could not verify this sale yet. Keep this sale open and check again. Do not record it twice.",code:"save_uncertain"} as const;
}

/** Total to collect has three legs. A refundable deposit does not reduce
 * drink revenue or either customer debt. No total is shown for a bad quote. */
export function sharedCheckoutCollectTotal(drinks:number,previous:number,deposit:number) {
  if(![drinks,previous,deposit].every(n=>Number.isSafeInteger(n)&&n>=0)) return null;
  const total=drinks+previous+deposit;
  return Number.isSafeInteger(total)&&total<=2147483647?total:null;
}
