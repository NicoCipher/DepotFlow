import assert from "node:assert/strict";
import { test } from "node:test";
import { bareCrateOwnerReceiptState, readBareCrateSaleRecovery, readBareCrateOwnerReceipt, type ExpectedBareCrateReceipt } from "./depot-bare-crate-recovery.ts";

const saleId = "11223344-1111-4111-8111-111111111111";
const ids = ["10000000-1111-4111-8111-111111111111", "20000000-1111-4111-8111-111111111111",
  "30000000-1111-4111-8111-111111111111", "a0000000-1111-4111-8111-111111111111"];
const rows = [
  { crateTypeId: ids[0], family: "NBL", pocketCount: 24, quantity: 3, observedAvailable: 5 },
  { crateTypeId: ids[1], family: "IB", pocketCount: 12, quantity: 1, observedAvailable: 1 },
  { crateTypeId: ids[2], family: "NBL", pocketCount: 20, quantity: 2, observedAvailable: 5 },
  { crateTypeId: ids[3], family: "Guinness", pocketCount: 15, quantity: 1, observedAvailable: 8 },
];
const legs = [{ method: "cash", amount: 9000 }, { method: "transfer", amount: 6000 }] as const;
const expected: ExpectedBareCrateReceipt = { extraEmptyCrates: rows, tenders: legs };
const response = { status: "saved", saleId, ...expected };

test("recovers four exact outgoing crate types and an exact cash and transfer payment in canonical order", () => {
  assert.deepEqual(readBareCrateSaleRecovery({
    ...response,
    extraEmptyCrates: [...rows].reverse(),
    tenders: [...legs].reverse(),
  }, expected), { kind: "saved", saleId, extraEmptyCrates: rows, tenders: legs });
});

test("holds a saved sale if any crate type is omitted, repeated, changed or unknown", () => {
  for (const extraEmptyCrates of [
    rows.slice(0, 3), undefined,
    [...rows.slice(0, 3), rows[0]],
    [...rows, { ...rows[3], crateTypeId: ids[3].toUpperCase() }],
    [...rows.slice(0, 3), { ...rows[3], family: "IB" }],
    [...rows.slice(0, 3), { ...rows[3], pocketCount: 20 }],
    [...rows.slice(0, 3), { ...rows[3], quantity: 2 }],
    [...rows.slice(0, 3), { ...rows[3], observedAvailable: 9 }],
    [...rows.slice(0, 3), { ...rows[3], crateTypeId: "not-a-uuid" }],
    [...rows.slice(0, 3), { ...rows[3], unchecked: true }],
  ]) assert.deepEqual(readBareCrateSaleRecovery({ ...response, extraEmptyCrates }, expected), { kind: "unknown" });
});

test("holds if tenders differ, even if the new tender amounts add to the same total", () => {
  for (const tenders of [
    undefined, legs.slice(0, 1), [legs[0], legs[0]],
    [{ method: "cash", amount: 8000 }, { method: "transfer", amount: 7000 }],
    [{ ...legs[0], oldDebt: 0 }, legs[1]],
    [{ ...legs[0], amount: "9000" }, legs[1]],
  ]) assert.deepEqual(readBareCrateSaleRecovery({ ...response, tenders }, expected), { kind: "unknown" });
});

test("fails closed on malformed status and envelope fields", () => {
  for (const value of [
    null, {}, { ...response, status: "unknown" }, { ...response, status: true },
    { ...response, saleId: "bad" }, { ...response, unexpected: true },
  ]) assert.deepEqual(readBareCrateSaleRecovery(value, expected), { kind: "unknown" });
});

test("ordinary crate receipt requires its actual method/amount, including truly unpaid",()=>{
  for(const [method,paid] of [["cash",100],["transfer",50],["pos",100],["not_recorded",0]] as const) {
    const tenders=paid? [{method:method as "cash"|"transfer"|"pos",amount:paid}]:[];
    const proof={status:"saved",saleId,extraEmptyCrates:rows,tenders};
    const expected={extraEmptyCrates:rows,tenders,ordinaryPayment:{method,paid}};
    assert.equal(readBareCrateSaleRecovery(proof,expected).kind,"saved");
    assert.equal(readBareCrateSaleRecovery(proof,{extraEmptyCrates:rows,tenders}).kind,"unknown");
    assert.deepEqual(readBareCrateOwnerReceipt(proof,saleId,paid,method),rows);
    assert.equal(readBareCrateOwnerReceipt(proof,saleId,paid,"mixed"),null);
    assert.equal(readBareCrateOwnerReceipt(proof,saleId,paid+1,method),null);
    assert.equal(readBareCrateSaleRecovery({...proof,tenders:[{method:"cash",amount:123}]},expected).kind,"unknown");
  }
});

test("saved receipt distinguishes no extra crates from unverifiable details",()=>{
  assert.deepEqual(bareCrateOwnerReceiptState(response,saleId,15000,"mixed"),{kind:"verified",rows});
  assert.deepEqual(bareCrateOwnerReceiptState({status:"unknown"},saleId,15000,"mixed"),{kind:"absent"});
  for(const value of [null,{status:"unavailable",saleId},{...response,tenders:[]},{}])
    assert.deepEqual(bareCrateOwnerReceiptState(value,saleId,15000,"mixed"),{kind:"unavailable"});
});
