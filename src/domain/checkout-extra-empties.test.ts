import assert from "node:assert/strict";
import test from "node:test";
import { planCheckoutExtraEmpties, partitionCheckoutExtraEmpties } from "./checkout-extra-empties.ts";

const id = (tail: string) => "5b100000-0000-4000-9000-0000000000" + tail;
const scope = { depotId: id("11"), customerId: id("12") };
const crate = { kind: "crate" as const, type: id("21"), quantity: 1 };
const bottles = { kind: "bottle" as const, type: "Goldberg 60cl", quantity: 2 };
const extras = { unmatchedCrates: { [crate.type]: 1 }, unmatchedBottles: { [bottles.type]: 2 } };
const oldNB = { ...scope, kind: crate.kind, type: crate.type, outstanding: 3, reserved: 0 };
const hold = { ...bottles, disposition: "hold" as const };
const older = { ...crate, disposition: "older_debt" as const, expectedOutstanding: 3 };
const unallocated = { ...crate, disposition: "unallocated" as const };

test("Castle Lite checkout: Goldberg bottles stay held, NB crate credits only the chosen old NB debt", () => {
  const plan = planCheckoutExtraEmpties(scope, extras, [hold, older], [oldNB]);
  assert.deepEqual(plan, { quarantined: [{ ...scope, ...hold }], olderCredits: [{ ...scope, ...older }] });
  assert.deepEqual(plan, planCheckoutExtraEmpties(scope, extras, [older, hold], [oldNB]));
  assert.equal(extras.unmatchedBottles[bottles.type], 2);
});

test("the same NB crate can instead stay unallocated without any debt credit", () => {
  assert.deepEqual(planCheckoutExtraEmpties(scope, extras, [hold, unallocated], [oldNB]), {
    quarantined: [{ ...scope, ...hold }, { ...scope, ...unallocated }], olderCredits: [],
  });
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold], [oldNB]), /each returned empty/);
});

test("stale quantity, foreign balance, exact bottle mismatch and double disposition cannot pass", () => {
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older], [{ ...oldNB, outstanding: 2 }]), /changed/);
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older],
    [{ ...oldNB, customerId: id("13") }]), /could not be confirmed/);
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older],
    [{ ...oldNB, depotId: id("14") }]), /could not be confirmed/);
  const castle = { ...scope, kind: "bottle" as const, type: "Castle Lite", outstanding: 2, reserved: 0 };
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [
    { ...bottles, disposition: "older_debt", expectedOutstanding: 2 }, unallocated,
  ], [castle]), /different physical type/);
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older, unallocated], [oldNB]), /twice/);
});

test("partial hold needs one explicit disposition per physical bottle; malformed quantities fail", () => {
  const first = { ...hold, quantity: 1 };
  const second = { ...bottles, quantity: 1, disposition: "unallocated" as const };
  assert.equal(planCheckoutExtraEmpties(scope, extras, [first, second, older], [oldNB]).quarantined.length, 2);
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [first, first, older], [oldNB]), /duplicate/);
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [{ ...hold, quantity: 1.5 }, older], [oldNB]), /twice/);
});

test("multiple balances of one physical type are invalid, not separate old sales to credit", () => {
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older], [oldNB, { ...oldNB }]),
    /could not be confirmed/);
});

test("actual returns are conserved without counting extras again in today's sale", () => {
  const viewed = { crates: [{ crateTypeId: crate.type, quantity: 2 }],
    bottles: [{ bottleType: bottles.type, quantity: 3 }] };
  const result = partitionCheckoutExtraEmpties(scope, viewed, extras, [hold, older], [oldNB]);
  assert.deepEqual(result.currentReturns, { crates: [{ crateTypeId: crate.type, quantity: 1 }],
    bottles: [{ bottleType: bottles.type, quantity: 1 }] });
  assert.equal(result.quarantined[0].quantity, 2);
  assert.equal(result.olderCredits[0].quantity, 1);
  assert.deepEqual(viewed, { crates: [{ crateTypeId: crate.type, quantity: 2 }],
    bottles: [{ bottleType: bottles.type, quantity: 3 }] });
  assert.throws(() => partitionCheckoutExtraEmpties(scope, { ...viewed, crates: [] }, extras,
    [hold, older], [oldNB]), /exceed the physical/);
  assert.throws(() => partitionCheckoutExtraEmpties(scope, { ...viewed, crates: [...viewed.crates, ...viewed.crates] },
    extras, [hold, older], [oldNB]), /physical return counts/);
});

test("ordinary older credits cannot consume the portion protected by a refundable deposit", () => {
  const debt = { ...oldNB, reserved: 2 };
  assert.equal(planCheckoutExtraEmpties(scope, extras, [hold, older], [debt]).olderCredits.length, 1);
  assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older],
    [{ ...debt, reserved: 3 }]), /deposit/);
  for (const reserved of [-1, 4, 1.5, NaN]) {
    assert.throws(() => planCheckoutExtraEmpties(scope, extras, [hold, older],
      [{ ...debt, reserved }]), /could not be confirmed/);
  }
});

test("three deposit-backed Trophy bottles cannot also settle one ordinary bottle debt",()=>{
 const type="Trophy";
 const unmatched={unmatchedCrates:{},unmatchedBottles:{[type]:3}};
 const balance={...scope,kind:"bottle" as const,type,outstanding:4,reserved:3};
 const attempted={kind:"bottle" as const,type,quantity:3,disposition:"older_debt" as const,expectedOutstanding:4};
 assert.throws(()=>planCheckoutExtraEmpties(scope,unmatched,[attempted],[balance]),/deposit/);
 const decision={...attempted,quantity:1};
 const held={kind:"bottle" as const,type,quantity:2,disposition:"hold" as const};
 const plan=planCheckoutExtraEmpties(scope,unmatched,[decision,held],[balance]);
 assert.equal(plan.olderCredits[0].quantity,1);
 assert.equal(plan.quarantined[0].quantity,2);
 // This is the ordinary allocation planner, not an authorization to refund
 // the held bottles as well. The deposit receipt return path is separate.
 assert.equal(balance.reserved,3);
});
