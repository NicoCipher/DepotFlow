import { isUuid } from "./ids.ts";
import { MAX_TENDER_NAIRA } from "./sale-tenders.ts";

export type BareCrateReceiptLine = {
  crateTypeId: string;
  pocketCount: number;
  family: string;
  quantity: number;
  observedAvailable: number;
};

export type BareCrateTenderLeg = { method: "cash" | "transfer" | "pos"; amount: number };

export type OrdinaryBareCratePayment = "cash" | "transfer" | "pos" | "not_recorded";

export type ExpectedBareCrateReceipt = {
  extraEmptyCrates: readonly BareCrateReceiptLine[];
  tenders: readonly BareCrateTenderLeg[];
  ordinaryPayment?: { method: OrdinaryBareCratePayment; paid: number };
};

const unknown = { kind: "unknown" } as const;

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) return null;
  return value as Record<string, unknown>;
}

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function readBareCrateLines(value: unknown): BareCrateReceiptLine[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30) return null;
  const rows: BareCrateReceiptLine[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const row = exactRecord(entry, ["crateTypeId", "pocketCount", "family", "quantity", "observedAvailable"]);
    if (!row) return null;
    const { crateTypeId, pocketCount, family, quantity, observedAvailable } = row;
    if (typeof crateTypeId !== "string" || !isUuid(crateTypeId) ||
        !whole(pocketCount, 1, 120) || typeof family !== "string" || !family.trim() || family.length > 80 ||
        !whole(quantity, 1, 100) || !whole(observedAvailable, quantity, MAX_TENDER_NAIRA)) return null;
    const id = crateTypeId.toLowerCase();
    if (seen.has(id)) return null;
    seen.add(id);
    rows.push({ crateTypeId: id, pocketCount, family, quantity, observedAvailable });
  }
  return rows.sort((a, b) => compare(a.crateTypeId, b.crateTypeId));
}

function tenderLines(value: unknown, minimum=2): BareCrateTenderLeg[] | null {
  if (!Array.isArray(value) || value.length < minimum || value.length > 3) return null;
  const rows: BareCrateTenderLeg[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const entry of value) {
    const row = exactRecord(entry, ["method", "amount"]);
    if (!row) return null;
    const { method, amount } = row;
    if ((method !== "cash" && method !== "transfer" && method !== "pos") ||
        !whole(amount, 1, MAX_TENDER_NAIRA) || seen.has(method)) return null;
    seen.add(method);
    total += amount;
    if (total > MAX_TENDER_NAIRA) return null;
    rows.push({ method, amount });
  }
  return rows.sort((a, b) => compare(a.method, b.method));
}

/** Actual ordinary payment, not fabricated split tender. */
export function ordinaryBareCrateTenders(method: unknown, paid: unknown): BareCrateTenderLeg[] | null {
  if (!whole(paid,0,MAX_TENDER_NAIRA)) return null;
  if (paid===0) return method==="not_recorded" ? [] : null;
  return method==="cash" || method==="transfer" || method==="pos" ? [{method,amount:paid}] : null;
}

/** A saved sale alone must never clear an outgoing-crate checkout. Both the
 * complete physical crate list and the reviewed tender legs must read back. */
export function readBareCrateSaleRecovery(value: unknown, expected: ExpectedBareCrateReceipt) {
  const row = exactRecord(value, ["status", "saleId", "extraEmptyCrates", "tenders"]);
  if (!row || row.status !== "saved" || typeof row.saleId !== "string" || !isUuid(row.saleId))
    return unknown;
  const extraEmptyCrates = readBareCrateLines(row.extraEmptyCrates);
  const ordinary=expected.ordinaryPayment;
  const tenders = tenderLines(row.tenders,ordinary ? 0 : 2);
  const reviewedCrates = readBareCrateLines(expected.extraEmptyCrates);
  const reviewedTenders = tenderLines(expected.tenders,ordinary ? 0 : 2);
  if (ordinary && JSON.stringify(ordinaryBareCrateTenders(ordinary.method,ordinary.paid))!==JSON.stringify(reviewedTenders)) return unknown;
  if (!extraEmptyCrates || !reviewedCrates || !tenders || !reviewedTenders ||
      JSON.stringify(extraEmptyCrates) !== JSON.stringify(reviewedCrates) ||
      JSON.stringify(tenders) !== JSON.stringify(reviewedTenders))
    return unknown;
  return { kind: "saved", saleId: row.saleId.toLowerCase(), extraEmptyCrates, tenders } as const;
}


/** Readback status for an existing receipt. Absence is not evidence of an
 * ordinary sale when the reader is installed but its response is malformed. */
export function bareCrateOwnerReceiptState(value:unknown,saleId:string,paid:number,paymentMethod:unknown) {
  const rows=readBareCrateOwnerReceipt(value,saleId,paid,paymentMethod);
  if (rows) return {kind:"verified",rows} as const;
  const absent=exactRecord(value,["status"]);
  if (absent?.status==="unknown") return {kind:"absent"} as const;
  return {kind:"unavailable"} as const;
}

/** Readback for a signed owner who already opened the saved receipt. The
 * route and amount must both match; the public receipt token is not used. */
export function readBareCrateOwnerReceipt(value:unknown,saleId:string,paid:number,paymentMethod:unknown="mixed") {
  const row=exactRecord(value,["status","saleId","extraEmptyCrates","tenders"]);
  if (!row || row.status!=="saved" || row.saleId!==saleId || !isUuid(saleId)) return null;
  const rows=readBareCrateLines(row.extraEmptyCrates);
  const ordinary=paymentMethod!=="mixed";
  const tenders=tenderLines(row.tenders,ordinary?0:2);
  if(ordinary && JSON.stringify(ordinaryBareCrateTenders(paymentMethod,paid))!==JSON.stringify(tenders)) return null;
  return rows && tenders && tenders.reduce((sum,leg)=>sum+leg.amount,0)===paid?rows:null;
}
