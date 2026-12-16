import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSalePayments, salePaymentStatus } from "./depot-sale-payments.ts";

test("sale status includes partial and full later settlement without rounding away kobo", () => {
  assert.deepEqual(salePaymentStatus(10300, 0, 4000), { received: 4000, remaining: 6300, status: "partial" });
  assert.deepEqual(salePaymentStatus(10300, 0, 10300), { received: 10300, remaining: 0, status: "paid" });
  assert.deepEqual(salePaymentStatus(10300.05, 9000.04, 1300), { received: 10300.04, remaining: 0.01, status: "partial" });
});
test("malformed payment summaries do not become trusted owner totals", () => {
  assert.deepEqual(parseSalePayments({ paidLater: {}, dayAmount: 0, offers: [] }), { paidLater: {}, dayAmount: 0, offers: [] });
  assert.equal(parseSalePayments({ paidLater: { wrong: 1 }, dayAmount: 0, offers: [] }), null);
  assert.equal(parseSalePayments({ paidLater: {}, dayAmount: -1, offers: [] }), null);
});
