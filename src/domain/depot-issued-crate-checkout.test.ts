import assert from "node:assert/strict";
import test from "node:test";
import { reviewIssuedCrateSale, type ReviewedIssuedCrateSale } from "./depot-issued-crate-checkout.ts";
import { emptyMultiAmounts } from "./multi-tenders.ts";

const businessId = "c7410000-0000-4000-9000-000000000001";
const customerId = "c7410000-0000-4000-9000-000000000051";
const requestId = "c7410000-0000-4000-9000-000000000271";
const crateId = "c7410000-0000-4000-9000-000000000032";
function fixture(): ReviewedIssuedCrateSale {
  return {
    businessId, customerId, requestId, businessDate: "2026-12-17", reviewedAmount: 12000,
    previousDebtPayment: 0, depositAmount: 0, explicitEmptiesOwed: true,
    payment: { methods: ["cash", "transfer"],
      received: { ...emptyMultiAmounts(), cash: "8000", transfer: "4300" },
      towardOldDebt: emptyMultiAmounts(), namedCustomer: true, changeStillOwed: true, saleTotal: 12000 },
    crateReview: { businessId, customerId, selectedCrateId: crateId, confirmedCrateId: crateId,
      observedAvailable: 3, quantity: 1 },
    crate: { businessId, id: crateId, family: "IB", isLegacy: false, pocketCount: 12 },
  };
}
test("pins the writer's exact cash, transfer, unpaid change, and separately issued crate", () => {
  const f = fixture();
  const before = structuredClone(f);
  assert.deepEqual(reviewIssuedCrateSale(f), {
    p_business_id: businessId, p_request_id: requestId, p_customer_id: customerId,
    p_business_date: "2026-12-17", p_sale_paid: 12000, p_received_cash: 8000,
    p_received_transfer: 4300, p_change_owed: 300, p_crate_type_id: crateId,
    p_crate_pockets: 12, p_crate_family: "IB", p_reviewed_crate_stock: 3,
  });
  assert.deepEqual(f, before);
});
test("does not silently rewrite the payment, apply old debt, or collect a deposit", () => {
  for (const patch of [
    { explicitEmptiesOwed: false }, { previousDebtPayment: 300 }, { depositAmount: 300 }, { reviewedAmount: 12500 },
  ]) assert.equal(reviewIssuedCrateSale({ ...fixture(), ...patch }), null);
  const f = fixture();
  assert.equal(reviewIssuedCrateSale({ ...f, payment: { ...f.payment, changeStillOwed: false } }), null);
  assert.equal(reviewIssuedCrateSale({ ...f, payment: { ...f.payment, namedCustomer: false } }), null);
  assert.equal(reviewIssuedCrateSale({ ...f, payment: { ...f.payment, received: { ...f.payment.received, transfer: "12000" } } }), null);
});
test("rejects unchecked stock, other depot, and more than one crate", () => {
  const f = fixture();
  for (const patch of [
    { observedAvailable: null }, { observedAvailable: 0 }, { quantity: 2 }, { businessId: requestId }, { customerId: requestId },
  ]) assert.equal(reviewIssuedCrateSale({ ...f, crateReview: { ...f.crateReview, ...patch } }), null);
});
