import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteCombinedCarryDeposit } from "./combined-carry-deposit-quote.ts";
import type { EmptiesMatchResult } from "./sale-empties.ts";
import type { SaleDepositTerms } from "./sale-deposit-quote.ts";

const drinkCrate = "cec00000-0000-4000-8000-000000000031";
const selectedCrate = "cec00000-0000-4000-8000-000000000032";
const drink = "cec00000-0000-4000-8000-000000000041";
const terms: SaleDepositTerms = {
  bottleAmount: 500, crates: [
    { crateTypeId: drinkCrate, pockets: 12, completeAmount: 8500, crateOnlyAmount: 2500 },
    { crateTypeId: selectedCrate, pockets: 20, completeAmount: 12500, crateOnlyAmount: 2500 },
  ],
};
const shortage: EmptiesMatchResult = {
  decisions: [], swaps: [], unmatchedCrates: {}, unmatchedBottles: {}, hasShortage: true,
  lines: [{ productId: drink, crateTypeId: drinkCrate, bottleType: "Trophy 60cl",
    cratesOut: 0, cratesSettled: 0, cratesOwed: 0, bottlesOut: 8, bottlesSettled: 0, bottlesOwed: 8 }],
};
const carry = [{ crateTypeId: selectedCrate, pocketCount: 20, family: "NB", quantity: 1, observedAvailable: 5 }];
const fixed = { pricing: "fixed", refundPolicy: "per-piece" } as const;

test("8 bottles and one distinct carrier price exactly ₦6500, without a fake drink SKU", () => {
  const q = quoteCombinedCarryDeposit(shortage, terms, carry, fixed);
  assert.equal(q.state, "ready");
  if (q.state !== "ready") return;
  assert.equal(q.amount, 6500);
  assert.deepEqual(q.components.map(x => [x.componentKey, x.quantity, x.amount]), [
    [`drink:${drink}:loose-bottle`, 8, 4000],
    [`carry:${selectedCrate}:bare-crate`, 1, 2500],
  ]);
  assert.equal(Object.hasOwn(q.components[1], "productId"), false);
});

test("custom ₦7001 is allocated once using original physical weights, exact conserved total", () => {
  const q = quoteCombinedCarryDeposit(shortage, terms, carry, {
    pricing: "custom", refundPolicy: "per-piece", customAmount: 7001,
  });
  assert.equal(q.state, "ready");
  if (q.state !== "ready") return;
  assert.equal(q.amount, 7001);
  assert.deepEqual(q.components.map(x => x.customAmount), [4308, 2693]);
  assert.equal(q.components.reduce((total, x) => total + x.amount, 0), 7001);
  assert.equal(terms.crates[1].crateOnlyAmount, 2500);
});

test("returned drink bottles do not create a deposit and separate carrier still does", () => {
  const returned = { ...shortage, lines: [{ ...shortage.lines[0], bottlesSettled: 8, bottlesOwed: 0 }] };
  const q = quoteCombinedCarryDeposit(returned, terms, carry, fixed);
  if (q.state !== "ready") assert.fail("expected valid carrier-only quote");
  assert.equal(q.amount, 2500);
  assert.equal(q.components.length, 1);
  assert.equal(q.components[0].origin, "carry-crate");
});

test("invalid, duplicated, stale, missing rate or mismatched exact crate does not quote", () => {
  for (const selection of [
    [], [carry[0], carry[0]], [{ ...carry[0], observedAvailable: 0 }],
    [{ ...carry[0], pocketCount: 12 }],
    [{ ...carry[0], crateTypeId: "cec00000-0000-4000-8000-000000000099" }],
  ]) assert.equal(quoteCombinedCarryDeposit(shortage, terms, selection, fixed).state, "blocked");
  assert.equal(quoteCombinedCarryDeposit(shortage, {
    ...terms, crates: [terms.crates[0], { ...terms.crates[1], crateOnlyAmount: null }],
  }, carry, fixed).state, "blocked");
  assert.equal(quoteCombinedCarryDeposit(shortage, terms, carry, {
    pricing: "fixed", refundPolicy: "complete-set",
  }).state, "blocked");
});
