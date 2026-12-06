import assert from "node:assert/strict";
import { test } from "node:test";
import { readSplitDrinkPayment, splitDrinkInputs } from "./tenant-split-payment.ts";

test("two or three drink payments are ordered and sum without any deposit", () => {
  assert.deepEqual(splitDrinkInputs({cash:"3500",transfer:"2500",pos:"1500"}, 8000), {
    paid:7500,tenders:[{method:"cash",amount:3500},{method:"pos",amount:1500},{method:"transfer",amount:2500}],
  });
  assert.equal(splitDrinkInputs({cash:"3500",transfer:"2500",pos:""},6000)?.paid,6000);
  assert.equal(splitDrinkInputs({cash:"3500",transfer:"2500",pos:"6000"},8000),null);
});
test("invalid, overflowing, one-leg, duplicate and debt-tagged inputs fail closed", () => {
  for (const value of ["0","-1","2.5","1,000","1e5","2147483648"])
    assert.equal(splitDrinkInputs({cash:"1200",transfer:value,pos:""},2147483647),null);
  assert.equal(readSplitDrinkPayment([{method:"cash",amount:150}],150),null);
  assert.equal(readSplitDrinkPayment([{method:"cash",amount:50},{method:"cash",amount:100}],150),null);
  assert.equal(readSplitDrinkPayment([{method:"cash",amount:50,oldDebtAmount:100},{method:"pos",amount:100}],150),null);
  assert.equal(readSplitDrinkPayment([{method:"cash",amount:50},{method:"pos",amount:100}],155),null);
});
