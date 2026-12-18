import assert from "node:assert/strict";
import test from "node:test";
import { readCustomerMoneySnapshot } from "./customer-money-read.ts";

const sale = "10000000-0000-4000-8000-000000000001";
const r = {sale_id:sale,receipt_number:"TEST-1",business_date:"2026-12-17",amount:300,status:"review"};
test("older receipts requiring confirmation withhold the net amount", () => {
  const input={customer_owes:100,depot_owes:null,open_count:0,review_count:1,receipts:[r]};
  assert.equal(readCustomerMoneySnapshot(input)?.depotOwes,null);
  assert.equal(readCustomerMoneySnapshot({...input,depot_owes:0}),null);
});
test("a bounded list is separate from the full outstanding total", () => {
  const fixture={customer_owes:100,depot_owes:300,open_count:1,review_count:0,receipts:[{...r,status:"open"}]};
  assert.equal(readCustomerMoneySnapshot(fixture)?.depotOwes,300);
  assert.equal(readCustomerMoneySnapshot({...fixture,depot_owes:Number.MAX_SAFE_INTEGER+1}),null);
  assert.equal(readCustomerMoneySnapshot({...fixture,receipts:[]}),null);
  assert.equal(readCustomerMoneySnapshot({...fixture,open_count:2,receipts:[fixture.receipts[0],fixture.receipts[0]]}),null);
});
