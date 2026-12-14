import { isUuid } from "./ids.ts";
import type { PackingSelection } from "./packing-crate-selection.ts";

export type PackingDepositConfirmation = { revision:number; amount:number; method:"cash"|"transfer"|"pos" };
export type PackingSaleDraft =
  | { customerId: string; selected: PackingSelection[]; deposit?: PackingDepositConfirmation; ordinaryDeposit?: PackingDepositConfirmation }
  | "needs_review";

export const packingSaveNeedsReview =
  "This draft includes a carry crate. Review it before saving the sale.";

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function readPackingSaleDraft(value: unknown, customerId: string): PackingSaleDraft | undefined {
  if (value === undefined) return undefined;
  // Never restore invalid packing data as a ready-to-save, drinks-only sale.
  if (!record(value) || typeof value.customerId !== "string" || !isUuid(value.customerId)
    || value.customerId !== customerId || !Array.isArray(value.selected)
    || value.selected.length < 1 || value.selected.length > 20) return "needs_review";

  const selected: PackingSelection[] = [];
  const ids = new Set<string>();
  for (const row of value.selected as unknown[]) {
    if (!record(row) || typeof row.crateTypeId !== "string" || !isUuid(row.crateTypeId)
      || typeof row.quantity !== "number" || !Number.isSafeInteger(row.quantity)
      || row.quantity < 1 || row.quantity > 2147483647) return "needs_review";
    const id = row.crateTypeId.toLowerCase();
    if (ids.has(id)) return "needs_review";
    ids.add(id);
    selected.push({crateTypeId:id,quantity:row.quantity});
  }
  const deposit=value.deposit===undefined?undefined:readPackingDepositConfirmation(value.deposit);
  if (value.deposit!==undefined&&!deposit) return "needs_review";
  const ordinaryDeposit=value.ordinaryDeposit===undefined?undefined:readPackingDepositConfirmation(value.ordinaryDeposit);
  if (value.ordinaryDeposit!==undefined&&(!ordinaryDeposit||!deposit)) return "needs_review";
  return {customerId,selected,...(deposit?{deposit}:{}),...(ordinaryDeposit?{ordinaryDeposit}:{})};
}

export function readPackingDepositConfirmation(value:unknown): PackingDepositConfirmation | null {
 if (!record(value)||typeof value.revision!=="number"||!Number.isSafeInteger(value.revision)||value.revision<1
   ||typeof value.amount!=="number"||!Number.isSafeInteger(value.amount)||value.amount<1||value.amount>2147483647
   ||(value.method!=="cash"&&value.method!=="transfer"&&value.method!=="pos")) return null;
 return {revision:value.revision,amount:value.amount,method:value.method};
}

/** Payment for the physical crate may never be substituted with a drink
 * payment or ordinary bottle deposit, even on receipt recovery. */
export function matchesPackingReceipt(
 value:unknown,selected:readonly PackingSelection[],payment:unknown,expected?:PackingDepositConfirmation,
):boolean {
 if (!Array.isArray(value)||value.length!==selected.length||!selected.length) return false;
 const quantities=new Map(selected.map(row=>[row.crateTypeId,row.quantity]));
 if (quantities.size!==selected.length) return false;
 let total=0;
 for (const row of value) {
   if (!record(row)||typeof row.crateTypeId!=="string"||!quantities.has(row.crateTypeId)
     ||row.quantity!==quantities.get(row.crateTypeId)||typeof row.depositTotal!=="number"
     ||!Number.isSafeInteger(row.depositTotal)||row.depositTotal<0
     ||(expected?row.depositTotal===0:row.depositTotal!==0)) return false;
   quantities.delete(row.crateTypeId);
   total+=row.depositTotal;
 }
 if (!expected) return payment==null && total===0;
 return record(payment)&&payment.amount===expected.amount&&payment.termsRevision===expected.revision
   &&payment.method===expected.method&&total===expected.amount;
}

/** An ordinary shortage deposit on a paid carry-crate sale has its own
 * immutable receipt. A missing, extra, or mismatched receipt is uncertain. */
export function matchesPackingOrdinaryDeposit(
 value:unknown,expected?:PackingDepositConfirmation,
):boolean {
 if (!expected) return value===null||value===undefined;
 return record(value)&&value.amount===expected.amount&&value.method===expected.method&&value.termsRevision===expected.revision;
}

export function matchesNoDepositPackingReceipt(value:unknown,selected:readonly PackingSelection[]):boolean {
 return matchesPackingReceipt(value,selected,undefined);
}

export function readTestPackingReceipt(
 value: unknown, payment: unknown,
): {items: {id:string;name:string;quantity:number}[]; deposit:PackingDepositConfirmation|null} | null {
 if (!Array.isArray(value) || value.length>20) return null;
 const deposit=payment==null?null:record(payment)
   ? readPackingDepositConfirmation({revision:payment.termsRevision,amount:payment.amount,method:payment.method})
   : null;
 if (payment!=null&&!deposit) return null;
 const seen=new Set<string>();
 const items:{id:string;name:string;quantity:number}[]=[];
 for (const row of value) {
   if (!record(row)||typeof row.crateTypeId!=="string"||!isUuid(row.crateTypeId)
     ||typeof row.name!=="string"||!row.name.trim()||row.name.length>150
     ||typeof row.quantity!=="number"||!Number.isSafeInteger(row.quantity)||row.quantity<1||row.quantity>2147483647) return null;
   const id=row.crateTypeId.toLowerCase();
   if (seen.has(id)) return null;
   seen.add(id);
   items.push({id,name:row.name,quantity:row.quantity});
 }
 if (!items.length) return deposit?null:{items,deposit};
 const selection=items.map(({id,quantity})=>({crateTypeId:id,quantity}));
 if (!matchesPackingReceipt(value,selection,payment,deposit??undefined)) return null;
 return {items,deposit};
}

export function readTestNoDepositPackingItems(value:unknown): {id:string;name:string;quantity:number}[] | null {
 return readTestPackingReceipt(value,null)?.items??null;
}

export type PackingDepositQuote =
 | {state:"no_deposit";amount:0}
 | {state:"deposit_due";amount:number;revision:number};

export function readPackingDepositQuote(value:unknown,customerId:string,selected:readonly PackingSelection[]):PackingDepositQuote|null {
 if (!record(value)||value.customerId!==customerId||!selected.length||!Array.isArray(value.crates)
   ||value.crates.length!==selected.length) return null;
 const items=new Map(selected.map(s=>[s.crateTypeId,s.quantity]));
 let total=0;
 for(const row of value.crates) {
   if (!record(row)||typeof row.crateTypeId!=="string"||!items.has(row.crateTypeId)||row.quantity!==items.get(row.crateTypeId)) return null;
   items.delete(row.crateTypeId);
   if (value.state==="deposit_due") {
     if(typeof row.unitAmount!=="number"||!Number.isSafeInteger(row.unitAmount)||row.unitAmount<1
       ||typeof row.quantity!=="number"||row.unitAmount*row.quantity!==row.amount) return null;
     total+=Number(row.amount);
   }
 }
 if (items.size) return null;
 if (value.state==="no_deposit"&&value.amount===0&&value.termsRevision===null) return {state:"no_deposit",amount:0};
 if (value.state!=="deposit_due"||total<1||total!==value.amount||total>2147483647
   ||typeof value.termsRevision!=="number"||!Number.isSafeInteger(value.termsRevision)||value.termsRevision<1) return null;
 return {state:"deposit_due",amount:total,revision:value.termsRevision};
}

/** Identifies the exact local review occurrence; never persist this identity
 * as proof of payment. A cached quote is not a write authorization. */
export function packingReviewIdentity(
 scope: {businessId:string;ownerId:string;draftId:string;reviewKey:string},
 draft: PackingSaleDraft | undefined,
): string | null {
 if (!draft || draft==="needs_review" || !scope.businessId || !scope.ownerId || !scope.draftId || !scope.reviewKey) return null;
 const reviewed=readPackingSaleDraft(draft,draft.customerId);
 if (!reviewed || reviewed==="needs_review") return null;
 const crates=[...reviewed.selected].sort((a,b)=>a.crateTypeId.localeCompare(b.crateTypeId));
 return JSON.stringify([scope.businessId,scope.ownerId,scope.draftId,scope.reviewKey,reviewed.customerId,crates]);
}

export type BoundPackingReview = {identity:string; quote:PackingDepositQuote};

export function packingDepositCheck(
 identity:string|null, review:BoundPackingReview|null, method:unknown,
): {key:string;deposit:PackingDepositConfirmation}|null {
 if (!identity || !review || review.identity!==identity || review.quote.state!=="deposit_due") return null;
 const deposit=readPackingDepositConfirmation({revision:review.quote.revision,amount:review.quote.amount,method});
 if (!deposit) return null;
 return {key:JSON.stringify([identity,deposit.revision,deposit.amount,deposit.method]),deposit};
}
