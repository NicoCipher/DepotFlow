import assert from "node:assert/strict";
import test from "node:test";
import { planLooseSaleCrates, planPackingCrateReturn, snapshotPackingCrateCheckout } from "./loose-sale-crates.ts";

const type = "a7300000-0000-4000-9000-000000000022";
const other = "a7300000-0000-4000-9000-000000000023";
const available = [{ crateTypeId: type, pocketCount: 20, available: 2 }];

test("three groups of six bottles can leave in one exact 20-pocket crate", () => {
  const quote = planLooseSaleCrates(6 + 6 + 6, [{ crateTypeId: type, quantity: 1 }], available);
  assert.deepEqual(quote, { crates: 1, pockets: 20, looseBottles: 18,
    items: [{ crateTypeId: type, pocketCount: 20, quantity: 1, expectedAvailable: 2 }] });
  assert.equal(planLooseSaleCrates(18, [], available).crates, 0);
});

test("partial packing is valid; charge and remaining bottles are not inferred", () => {
  const quote = planLooseSaleCrates(18, [{ crateTypeId: type, quantity: 1 }],
    [{ ...available[0], pocketCount: 12 }]);
  assert.equal(quote.pockets, 12, "Some bottles may leave outside of the crate.");
  assert.equal(quote.looseBottles, 18);
});

test("no stock borrowing across crate types, duplicate rows or negative counts", () => {
  for (const selection of [
    [{ crateTypeId: other, quantity: 1 }],
    [{ crateTypeId: type, quantity: 3 }],
    [{ crateTypeId: type, quantity: -1 }],
    [{ crateTypeId: type, quantity: 1 }, { crateTypeId: type, quantity: 1 }],
  ]) assert.throws(() => planLooseSaleCrates(18, selection, available));
  assert.throws(() => planLooseSaleCrates(0, [{ crateTypeId: type, quantity: 1 }], available));
});

const loan = {
  id: "a7300000-0000-4000-9000-000000000011",
  businessId: "a7300000-0000-4000-9000-000000000012",
  customerId: "a7300000-0000-4000-9000-000000000013",
  saleId: "a7300000-0000-4000-9000-000000000014",
  crateTypeId: type, issued: 1, returned: 0, depositPerCrate: 0,
};
const returned = {
  requestId: "a7300000-0000-4000-9000-000000000015",
  loanId: loan.id, businessId: loan.businessId, customerId: loan.customerId, crateTypeId: type, quantity: 1,
};

test("a familiar customer's no-deposit return restores the exact crate without refund money", () => {
  assert.deepEqual(planPackingCrateReturn(loan, returned), {
    requestId: returned.requestId, loanId: loan.id, crateTypeId: type,
    restoredCrates: 1, remainingCrates: 0, refundEligible: 0,
  });
  assert.throws(() => planPackingCrateReturn({ ...loan, returned: 1 },
    { ...returned, requestId: other }), /still owed/);
});

test("paid packing crate returns use the original crate-only amount and reject another depot or crate", () => {
  const quoted = planPackingCrateReturn({ ...loan, depositPerCrate: 1500 }, returned);
  assert.equal(quoted.refundEligible, 1500);
  assert.throws(() => planPackingCrateReturn(loan, { ...returned, businessId: other }), /this customer/);
  assert.throws(() => planPackingCrateReturn(loan, { ...returned, customerId: other }), /this customer/);
  assert.throws(() => planPackingCrateReturn(loan, { ...returned, crateTypeId: other }), /this customer/);
});

const saleContext = {businessId: loan.businessId, customerId: loan.customerId, requestId: returned.requestId};
const selection = [{crateTypeId: type, quantity: 1}, {crateTypeId: other, quantity: 1}];
const both = [...available, {crateTypeId: other, pocketCount: 12, available: 3}];
const crateTerms = [{crateTypeId: type, rateNaira: 1500, depositRequired: true},
  {crateTypeId: other, rateNaira: 900, depositRequired: false}];

test("packing snapshot is stable for reordered choices, without availability counters", () => {
  const first = snapshotPackingCrateCheckout(saleContext, planLooseSaleCrates(18, selection, both), crateTerms, true);
  assert.deepEqual(first, snapshotPackingCrateCheckout(saleContext,
    planLooseSaleCrates(18, [...selection].reverse(), both.map(row => ({...row, available: 1}))), crateTerms, true));
  assert.equal(first?.depositNaira, 2400);
  assert.equal(first?.items[0].depositPerCrate, 1500);
  assert.notDeepEqual(first, snapshotPackingCrateCheckout(saleContext, planLooseSaleCrates(18, selection, both),
    [{...crateTerms[0], rateNaira: 1400}, crateTerms[1]], true));
  assert.notDeepEqual(first, snapshotPackingCrateCheckout({...saleContext, customerId: other},
    planLooseSaleCrates(18, selection, both), crateTerms, true));
});

test("regular walk-in stays unchanged; a loan needs a named holder and verified terms", () => {
  assert.equal(snapshotPackingCrateCheckout({...saleContext, customerId: null},
    planLooseSaleCrates(18, [], both), [], false), null);
  const plan = planLooseSaleCrates(18, [selection[1]], both);
  assert.throws(() => snapshotPackingCrateCheckout({...saleContext, customerId: null}, plan, crateTerms, false), /Choose a customer/);
  assert.throws(() => snapshotPackingCrateCheckout(saleContext, plan, [], false), /could not be verified/);
  assert.equal(snapshotPackingCrateCheckout(saleContext, plan, [{...crateTerms[1], rateNaira: null}], false)?.depositNaira, 0);
  assert.throws(() => snapshotPackingCrateCheckout(saleContext, plan, [{...crateTerms[1], rateNaira: null}], true), /before collecting/);
  assert.throws(() => snapshotPackingCrateCheckout(saleContext,
    planLooseSaleCrates(18, [selection[0]], both), crateTerms, false), /Collect the required/);
  assert.throws(() => planLooseSaleCrates(18, selection, [...both, both[0]]), /could not be verified/);
});
