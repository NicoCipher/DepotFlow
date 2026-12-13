import { isUuid } from "./ids.ts";
import type { DeliveryEntry } from "./stock-deliveries.ts";

export type PurchaseDraft = { date: string; entries: DeliveryEntry[]; edit: DeliveryEntry | null; firstId?: string };
export type FirstPackDraft = { date: string; crates: string; cost: string; emptySource: "" | "none" | "nb" };
const numberText = (v: unknown): v is string => typeof v === "string" && /^\d{0,10}$/.test(v);
const dateText = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function entry(raw: unknown): DeliveryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r=raw as Record<string, unknown>;
  if (typeof r.productId!=="string" || !isUuid(r.productId) || !numberText(r.crates) || !numberText(r.cost)) return null;
  const out: DeliveryEntry = {productId:r.productId,crates:r.crates,cost:r.cost};
  if (r.loose!==undefined) {
    if (typeof r.loose!=="number" || !Number.isSafeInteger(r.loose) || r.loose<0 || r.loose>120) return null;
    out.loose=r.loose;
  }
  for (const key of ["outCrates","fullCratesOut","outBottles","returnedOut","swapOut"] as const) {
    const value=r[key];
    if(value!==undefined) {
      if(!numberText(value)) return null;
      out[key]=value;
    }
  }
  return out;
}

export const purchaseDraftKey=(owner:string,depot:string|null)=>`depotflow:purchase-draft:v1:${owner}:${depot??"original"}`;

export function parsePurchaseDraft(raw: string | null): PurchaseDraft | null {
  if (!raw || raw.length>60000) return null;
  try {
    const d=JSON.parse(raw) as Record<string,unknown>;
    if (!d || !dateText(d.date) || !Array.isArray(d.entries) || d.entries.length>100 ||
        (d.firstId!==undefined && (typeof d.firstId!=="string" || !isUuid(d.firstId)))) return null;
    const entries=d.entries.map(entry);
    if (entries.some(r=>r===null) || new Set(entries.map(r=>r?.productId)).size!==entries.length) return null;
    const edit=d.edit===null?null:entry(d.edit);
    if (d.edit!==null && !edit) return null;
    return {date:d.date,entries:entries as DeliveryEntry[],edit,firstId:d.firstId as string|undefined};
  } catch { return null; }
}

export function parseFirstPackDraft(raw: string | null): FirstPackDraft | null {
  if (!raw || raw.length>1000) return null;
  try {
    const d=JSON.parse(raw) as Record<string,unknown>;
    if (!d || !dateText(d.date) || !numberText(d.crates) || !numberText(d.cost) ||
      (d.emptySource!=="" && d.emptySource!=="none" && d.emptySource!=="nb")) return null;
    return {date:d.date,crates:d.crates,cost:d.cost,emptySource:d.emptySource};
  } catch { return null; }
}
