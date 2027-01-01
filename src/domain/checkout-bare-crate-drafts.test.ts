import assert from "node:assert/strict";
import { test } from "node:test";
import { carryCratePickerStep, emptySaleDraft, readSaleDraft, saleSaveConfirmationKey } from "./sale-builder.ts";
import { parkActiveSale, readSaleDrafts, resumeSale, selectSaleCustomer, type SaleDrafts } from "./sale-drafts.ts";
import { transitionSaleToReview } from "./sale-review-transition.ts";

const requestId = "11111111-1111-4111-8111-111111111111";
const customerId = "22222222-2222-4222-8222-222222222222";
const newId = "33333333-3333-4333-8333-333333333333";
const crates = [12, 20, 24, 30].map((pocketCount, index) => ({
  crateTypeId: `4000000${index}-4444-4444-8444-444444444444`,
  pocketCount, family: index < 2 ? "IB" : "NBL", quantity: index + 1, observedAvailable: 12,
}));
const payment = { ...emptySaleDraft, customerId, step: "payment" as const, paymentMode: "split" as const,
  splitCash: "1000", splitTransfer: "500", paid: "1500", bareCrates: crates };
const reviewed = { lines: [], businessDate: "2026-12-17" };

function stored(): SaleDrafts {
  return { version: 2, active: { id: requestId, pausedAt: null, draft: payment }, paused: [] };
}

test("four bare crate types survive pause, reload and exact Payment to Review without changing received money", () => {
  const paused = parkActiveSale(stored(), requestId, "2026-12-17T12:00:00Z");
  const resumed = resumeSale(readSaleDrafts(JSON.stringify(paused)), requestId, "2026-12-17T12:01:00Z");
  assert.deepEqual(resumed.active?.draft.bareCrates, crates);
  const next = transitionSaleToReview(resumed, requestId, resumed.active!.draft, reviewed, newId);
  assert.deepEqual(next.active?.draft.bareCrates, crates);
  assert.equal(next.active?.draft.paymentMode, "split");
  assert.equal(next.active?.draft.splitCash, "1000");
  assert.equal(next.active?.draft.splitTransfer, "500");
  assert.equal(next.active?.draft.paid, "1500");
});

test("malformed or duplicate persisted crate selections stay blocked in both draft readers", () => {
  for (const bareCrates of [null, [], {}, [...crates, crates[0]], [{ ...crates[0], observedAvailable: 0 }]]) {
    const stale = { ...payment, bareCrates };
    assert.equal(readSaleDraft(JSON.stringify(stale)).bareCrates, null);
    const initial = stored();
    const restored = readSaleDrafts(JSON.stringify({ ...initial, active: { ...initial.active, draft: stale } }));
    assert.equal(restored.active?.draft.bareCrates, null);
    assert.throws(() => transitionSaleToReview(restored, requestId, restored.active!.draft, reviewed, newId),
      /Check the extra empty crates/);
  }
});

test("changing crates in another tab invalidates Review and changing customer cannot silently move crate debt", () => {
  const initial = stored();
  const changed: SaleDrafts = { ...initial, active: { ...initial.active!, draft: {
    ...payment, bareCrates: [{ ...crates[0], quantity: 2 }, ...crates.slice(1)],
  } } };
  assert.throws(() => transitionSaleToReview(changed, requestId, payment, reviewed, newId), /sale changed/i);
  assert.notEqual(saleSaveConfirmationKey(initial.active!.draft, 0, 1500),saleSaveConfirmationKey(changed.active!.draft,0,1500));
  assert.throws(()=>selectSaleCustomer(initial,requestId,newId,newId),/extra empty crates/);
});

test("drafts with no bare crate choice remain absent, not a fake crate checkout", () => {
  const without = { ...payment, bareCrates: undefined };
  assert.equal(readSaleDraft(JSON.stringify(without)).bareCrates, undefined);
  assert.equal(readSaleDrafts(JSON.stringify({ ...stored(), active: { ...stored().active, draft: without } }))
    .active?.draft.bareCrates, undefined);
});


test("adding separate crates on payment cannot move the picker away from a whole-crate sale", () => {
  assert.equal(carryCratePickerStep(true,false),"payment");
  assert.equal(carryCratePickerStep(true,true),"empties");
  assert.equal(carryCratePickerStep(false,true),"payment");
  assert.equal(carryCratePickerStep(false,false),"payment");
  // Changing loose drinks to only whole crates leaves the stale selection
  // editable on payment, while the ordinary writer still rejects the save.
  const changedToWhole = { ...payment, lines: [{ productId: newId,
    quantity: { crates:1, fraction:0 as const, bottles:0 } }] };
  assert.equal(carryCratePickerStep(true,changedToWhole.lines.some(line=>line.quantity.bottles>0||line.quantity.fraction>0)),"payment");
});
