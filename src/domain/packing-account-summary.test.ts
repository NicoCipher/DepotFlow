import assert from "node:assert/strict";
import test from "node:test";
import { readPackingAccount, readPackingCursor } from "./packing-account-summary.ts";

const id = (n: number) => "a7320000-0000-4000-9000-" + String(n).padStart(12, "0");
const loan = (i: number) => ({ saleId: id(i), crateTypeId: id(30 + i), name: "NB", quantityOwed: 2 });
const thirteen = Array.from({ length: 13 }, (_, i) => loan(i));
const next = { ...loan(11), at: "2026-12-13T14:30:00.000031+00:00" };
const first = { outstandingCrates: 26, outstandingLoans: 13, loans: thirteen.slice(0, 12), next };
const second = { ...first, loans: thirteen.slice(12), next: null };

test("keeps a full balance across both pages and preserves cursor precision", () => {
  const parsed = readPackingAccount(first, null);
  assert.equal(parsed?.total, 26);
  assert.equal(parsed?.loans.length, 12);
  assert.equal(parsed?.next?.at, next.at);
  assert.equal(readPackingAccount(second, parsed?.next ?? null)?.total, 26);
});
test("rejects truncated, inconsistent, duplicate and malformed pages", () => {
  assert.equal(readPackingAccount(second, null), null);
  assert.equal(readPackingAccount({ ...first, outstandingCrates: 24 }, null), null);
  assert.equal(readPackingAccount({ ...first, loans: [loan(0), loan(0), ...first.loans.slice(2)] }, null), null);
  assert.equal(readPackingAccount({ ...first, next: { ...next, saleId: id(90) } }, null), null);
  assert.equal(readPackingAccount(first, next), null);
  assert.equal(readPackingCursor({ ...next, at: "2026-15-13T14:30:00.000031+00:00" }), null);
  assert.equal(readPackingCursor({ ...next, crateTypeId: [id(1), id(2)] }), null);
});
test("can show a positive exact total when balances change on the last page", () => {
  assert.equal(readPackingAccount({ ...second, loans: [] }, next)?.total, 26);
  assert.deepEqual(readPackingAccount({ outstandingCrates: 0, outstandingLoans: 0, loans: [], next: null }, null),
    { total: 0, outstandingLoans: 0, loans: [], next: null });
});
