import assert from "node:assert/strict";
import { test } from "node:test";
import { readCustomerPickupHistory, returnQuantity } from "./customer-return-history.ts";

const requestId = "aac00000-0000-4000-8000-000000000051";
const saleId = "aac00000-0000-4000-8000-000000000061";
const pickup = { requestId, businessDate: "2026-12-08", complete: [{quantity: 69}], bare: [], loose: [] };
const linkedSettlement = {
  saleId, receipt: "DF-000000044", saleVoided: false,
  bottles: [{name: "Flying Fish", quantity: 10}, {name: "Goldberg", quantity: 6}, {name: "Trophy", quantity: 6}],
};
test("existing and new pickup responses preserve the original physical quantity", () => {
  const old = readCustomerPickupHistory([pickup]);
  assert.equal(old?.[0]?.linkedSettlement, undefined);
  const history = readCustomerPickupHistory([{...pickup, linkedSettlement}]);
  assert.ok(history?.[0]?.linkedSettlement);
  assert.equal(history.length, 1);
  assert.equal(returnQuantity(history[0].complete), 69);
  assert.equal(returnQuantity(history[0].linkedSettlement.bottles), 22);
});
test("missing or malformed history is not an empty successful response", () => {
  assert.deepEqual(readCustomerPickupHistory([]), []);
  assert.equal(readCustomerPickupHistory(null), null);
  assert.equal(readCustomerPickupHistory([{...pickup, linkedSettlement: {...linkedSettlement, saleId: "not-a-sale"}}]), null);
  assert.equal(readCustomerPickupHistory([{...pickup, linkedSettlement: {...linkedSettlement, bottles: [{name:"Trophy",quantity:0}]}}]), null);
});
