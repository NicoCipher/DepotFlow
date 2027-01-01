import assert from "node:assert/strict";
import { test } from "node:test";
import { readAccountReceipt, readCheckoutAccountReceipt } from "./account-receipt.ts";

test("historical statement shows B/D, both allocations and exact C/D", () => {
  const snapshot = { bd: 5000, saleTotal: 12000, paidOld: 3000, paidSale: 8000, collected: 11000, cd: 6000, debtPaymentReference: "DF-000000002" };
  assert.deepEqual(readAccountReceipt(snapshot), snapshot);
});
test("fully unpaid new sale is a statement, not a payment", () => {
  assert.equal(readAccountReceipt({ bd: 2000, saleTotal: 10000, paidOld: 0, paidSale: 0, collected: 0, cd: 12000, debtPaymentReference: null })?.cd, 12000);
});
test("old receipts without historical account data are preserved as legacy", () => {
  assert.equal(readAccountReceipt(null), null);
});
test("wrong or changed account arithmetic is never presented as verified", () => {
  const good = { bd: 5000, saleTotal: 12000, paidOld: 3000, paidSale: 8000, collected: 11000, cd: 6000, debtPaymentReference: null };
  assert.equal(readAccountReceipt({ ...good, cd: 0 }), null);
  assert.equal(readAccountReceipt({ ...good, paidOld: 9000 }), null);
  assert.equal(readAccountReceipt({ ...good, collected: 12000 }), null);
  assert.equal(readAccountReceipt({ ...good, saleTotal: -1 }), null);
  assert.equal(readAccountReceipt({ ...good, bd: "5000" }), null);
});

test("tenant previous balance proves its payment purpose and agrees with original drink amounts",()=>{
  const snapshot={bd:2000,saleTotal:8000,paidSale:7500,paidOld:1000,collected:8500,cd:1500,debtPaymentReference:"DF-DEMO-OLD",oldDebtMethod:"pos"};
  assert.deepEqual(readCheckoutAccountReceipt(snapshot,8000,7500),snapshot);
  assert.equal(readCheckoutAccountReceipt(snapshot,8000,8500),null);
  assert.equal(readCheckoutAccountReceipt({...snapshot,oldDebtMethod:"mixed"},8000,7500),null);
  assert.equal(readCheckoutAccountReceipt({...snapshot,debtPaymentReference:null},8000,7500),null);
});

test("mixed previous debt needs the exact frozen positive methods, not today's sale methods",()=>{
  const snapshot={bd:2000,saleTotal:8000,paidSale:7500,paidOld:1000,collected:8500,cd:1500,
    debtPaymentReference:"DF-DEMO-OLD",oldDebtMethod:"mixed",
    oldDebtTenders:[{method:"pos",amount:500},{method:"cash",amount:500}]};
  assert.deepEqual(readCheckoutAccountReceipt(snapshot,8000,7500),{
    ...snapshot,oldDebtTenders:[{method:"cash",amount:500},{method:"pos",amount:500}],
  });
  for(const invalid of [
    undefined, [], [{method:"cash",amount:1000}],
    [{method:"cash",amount:500},{method:"cash",amount:500}],
    [{method:"cash",amount:800},{method:"pos",amount:500}],
    [{method:"cash",amount:"500"},{method:"pos",amount:500}],
    [{method:"cash",amount:500},{method:"unknown",amount:500}],
    [{method:"cash",amount:1000},{method:"pos",amount:0}],
  ]) assert.equal(readCheckoutAccountReceipt({...snapshot,oldDebtTenders:invalid},8000,7500),null);
  assert.equal(readCheckoutAccountReceipt({...snapshot,oldDebtMethod:"cash"},8000,7500),null);
  assert.equal(readCheckoutAccountReceipt({...snapshot,debtPaymentReference:null},8000,7500),null);
  assert.equal(readCheckoutAccountReceipt(snapshot,8000,8500),null);
});
