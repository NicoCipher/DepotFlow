import { isUuid } from "./ids.ts";
import type { PackingSelection } from "./packing-crate-selection.ts";

export type PackingSaleDraft =
  | { customerId: string; selected: PackingSelection[] }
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
  return {customerId,selected};
}

/** Do not report success from a drink-only, extra, or deposit-bearing receipt. */
export function matchesNoDepositPackingReceipt(value:unknown,selected:readonly PackingSelection[]):boolean {
 if (!Array.isArray(value) || value.length!==selected.length || !selected.length) return false;
 const quantities=new Map(selected.map(row=>[row.crateTypeId,row.quantity]));
 if (quantities.size!==selected.length) return false;
 for (const row of value) {
   if (!record(row) || typeof row.crateTypeId!=="string" || !quantities.has(row.crateTypeId)
     || row.quantity!==quantities.get(row.crateTypeId) || row.depositTotal!==0) return false;
   quantities.delete(row.crateTypeId);
 }
 return quantities.size===0;
}

export function readTestNoDepositPackingItems(value:unknown): {id:string;name:string;quantity:number}[] | null {
 if (!Array.isArray(value) || value.length>20) return null;
 const seen=new Set<string>();
 const result:{id:string;name:string;quantity:number}[]=[];
 for(const row of value) {
   if (!record(row)||typeof row.crateTypeId!=="string"||!isUuid(row.crateTypeId)||seen.has(row.crateTypeId)
     ||typeof row.name!=="string"||!row.name.trim()||row.name.length>150
     ||typeof row.quantity!=="number"||!Number.isSafeInteger(row.quantity)||row.quantity<1
     ||row.depositTotal!==0) return null;
   seen.add(row.crateTypeId);
   result.push({id:row.crateTypeId,name:row.name,quantity:row.quantity});
 }
 return result;
}
