import assert from "node:assert/strict";
import test from "node:test";
import { customerMoneyPosition } from "./customer-money-position.ts";

test("known amounts show the correct direction and colour from the depot's perspective", () => {
  assert.deepEqual(customerMoneyPosition(825, 0), {state:"they-owe",label:"They owe us",amount:825,tone:"receivable"});
  assert.deepEqual(customerMoneyPosition(0, 300), {state:"we-owe",label:"We owe them",amount:300,tone:"payable"});
  assert.equal(customerMoneyPosition(825, 300).amount, 525);
  assert.equal(customerMoneyPosition(100, 300).amount, 200);
});

test("zero balances and offsetting debts are not the same", () => {
  assert.equal(customerMoneyPosition(0, 0).label, "Nothing owed");
  assert.equal(customerMoneyPosition(300, 300).label, "Net balance: zero");
});

test("failed or invalid reads never look like zero or flip the balance direction", () => {
  for (const invalid of [null, -1, -0.1, 20.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(customerMoneyPosition(invalid, 300).state, "unavailable");
    assert.equal(customerMoneyPosition(0, invalid).state, "unavailable");
  }
});
