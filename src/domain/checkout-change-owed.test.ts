import assert from "node:assert/strict";
import { test } from "node:test";
import { previewCheckoutChangeOwed } from "./checkout-change-owed.ts";

const input = {
  namedCustomer: true, changeStillOwed: true, saleTotal: 12000,
  methods: ["cash", "transfer"] as const,
  received: { cash: "8000", transfer: "4300", pos: "0" },
  towardOldDebt: { cash: "0", transfer: "0", pos: "0" },
};

test("change owed is separate from money applied to the drinks or older debts", () => {
  const out = previewCheckoutChangeOwed(input);
  assert.ok(out);
  assert.equal(out.totalReceived, 12300);
  assert.deepEqual(out.received, input.received);
  assert.equal(out.salePaid, 12000);
  assert.equal(out.oldDebtPaid, 0);
  assert.equal(out.depositPaid, 0);
  assert.equal(out.changeOwed, 300);
  assert.deepEqual(out.saleTenders.map(t => [t.method, t.saleAmount]), [["cash", 7700], ["transfer", 4300]]);
});

test("change is not inferred, silently netted, or assigned against noncash tender", () => {
  for (const bad of [
    { ...input, namedCustomer: false },
    { ...input, changeStillOwed: false },
    { ...input, towardOldDebt: { ...input.towardOldDebt, transfer: "300" } },
    { ...input, saleTotal: 12300 },
    { ...input, received: { ...input.received, cash: "10", transfer: "12300" } },
  ]) assert.equal(previewCheckoutChangeOwed(bad), null);
});
