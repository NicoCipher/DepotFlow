import { isUuid } from "./ids.ts";

const pageSize = 12;
export type PackingCursor = { at: string; saleId: string; crateTypeId: string };
type PackingLoan = { saleId: string; crateTypeId: string; name: string; quantityOwed: number };
type PackingAccount = { total: number; outstandingLoans: number; loans: PackingLoan[]; next: PackingCursor | null };

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const uuid = (value: unknown): value is string => typeof value === "string" && isUuid(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function readPackingCursor(value: unknown): PackingCursor | null {
  const row = object(value);
  if (!row || !uuid(row.saleId) || !uuid(row.crateTypeId) || typeof row.at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(row.at) ||
      !Number.isFinite(Date.parse(row.at))) return null;
  // Do not reformat: PostgreSQL can distinguish timestamps within a millisecond.
  return { at: row.at, saleId: row.saleId, crateTypeId: row.crateTypeId };
}

export function readPackingAccount(value: unknown, after: PackingCursor | null): PackingAccount | null {
  const row = object(value);
  if (!row || !count(row.outstandingCrates) || !count(row.outstandingLoans) ||
      row.outstandingCrates < row.outstandingLoans ||
      (row.outstandingLoans === 0 && row.outstandingCrates !== 0) ||
      !Array.isArray(row.loans) || row.loans.length > pageSize || row.loans.length > row.outstandingLoans) return null;

  const loans: PackingLoan[] = [];
  const seen = new Set<string>();
  let units = 0;
  for (const value of row.loans) {
    const loan = object(value);
    if (!loan || !uuid(loan.saleId) || !uuid(loan.crateTypeId) || typeof loan.name !== "string" ||
        !loan.name.trim() || !count(loan.quantityOwed) || loan.quantityOwed === 0) return null;
    const key = loan.saleId.toLowerCase() + ":" + loan.crateTypeId.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    units += loan.quantityOwed;
    loans.push({ saleId: loan.saleId, crateTypeId: loan.crateTypeId, name: loan.name, quantityOwed: loan.quantityOwed });
  }

  const next = row.next === null ? null : readPackingCursor(row.next);
  if (!Number.isSafeInteger(units) || row.outstandingCrates - units < row.outstandingLoans - loans.length ||
      (row.next !== null && !next)) return null;
  if (next) {
    const last = loans.at(-1);
    if (loans.length !== pageSize || row.outstandingLoans <= loans.length ||
        next.saleId !== last?.saleId || next.crateTypeId !== last?.crateTypeId ||
        (after && next.at === after.at && next.saleId === after.saleId && next.crateTypeId === after.crateTypeId)) return null;
  } else if (!after && (loans.length !== row.outstandingLoans || units !== row.outstandingCrates)) return null;

  return { total: row.outstandingCrates, outstandingLoans: row.outstandingLoans, loans, next };
}
