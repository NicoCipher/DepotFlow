import assert from "node:assert/strict";
import { test } from "node:test";
import { emptySaleDraft } from "./sale-builder.ts";
import { readSaleDrafts, type SaleDrafts } from "./sale-drafts.ts";
import { transitionSaleToReview } from "./sale-review-transition.ts";

const draft = {
  ...emptySaleDraft,
  customerId: "11111111-1111-4111-8111-111111111111",
  step: "payment" as const,
  paid: "1700",
  oldDebtPaid: "0",
  paymentMethod: "cash",
  lines: [{
    productId: "22222222-2222-4222-8222-222222222222",
    quantity: { crates: 0, fraction: 0 as const, bottles: 1 },
  }],
  emptiesV2: { ...emptySaleDraft.emptiesV2, confirmedAllReturned: "confirmed" },
};
const state: SaleDrafts = {
  version: 2,
  active: { id: "33333333-3333-4333-8333-333333333333", draft, pausedAt: null },
  paused: [],
};
const reviewed = {
  lines: draft.lines.map((line) => ({
    ...line,
    reviewExpected: {
      full: 10000, half: null, quarter: null, bottle: 1700, size: 24,
      crate: "44444444-4444-4444-8444-444444444444",
      returnable: false, bottleType: null, stock: 48,
    },
  })),
  businessDate: "2026-10-17",
};

test("P0: ₦1700 Cash, ₦0 previous debt advances Payment to durable Review", () => {
  const next = transitionSaleToReview(state, state.active!.id, draft, reviewed,
    "55555555-5555-4555-8555-555555555555");
  assert.equal(next.active?.draft.step, "review");
  assert.equal(next.active?.draft.paid, "1700");
  assert.equal(next.active?.draft.paymentMethod, "cash");
  assert.equal(next.active?.draft.oldDebtPaid, "0");
  assert.deepEqual(next.active?.draft.lines, reviewed.lines);
  assert.equal(readSaleDrafts(JSON.stringify(next)).active?.draft.step, "review");
  assert.equal(state.active?.draft.step, "payment", "source draft remains intact");
});

test("Review never attaches a checked price to money edited in another tab", () => {
  const changed: SaleDrafts = {
    ...state, active: { ...state.active!, draft: { ...draft, paid: "1600" } },
  };
  assert.throws(() =>
    transitionSaleToReview(changed, state.active!.id, draft, reviewed,
      "55555555-5555-4555-8555-555555555555"),
    /sale changed while Review/i);
  assert.equal(changed.active?.draft.step, "payment");
});

test("Review refuses a changed sale identity, step or empty-return decision", () => {
  const changedEmpties: SaleDrafts = {
    ...state, active: {
      ...state.active!, draft: {
        ...draft, emptiesV2: { ...draft.emptiesV2, returnedBottles: { wrong: "1" } },
      },
    },
  };
  const otherStep: SaleDrafts = {
    ...state, active: { ...state.active!, draft: { ...draft, step: "empties" } },
  };
  for (const s of [changedEmpties, otherStep]) {
    assert.throws(() =>
      transitionSaleToReview(s, state.active!.id, draft, reviewed,
        "55555555-5555-4555-8555-555555555555"), /sale changed/i);
  }
  assert.throws(() =>
    transitionSaleToReview(state, "66666666-6666-4666-8666-666666666666",
      draft, reviewed, "55555555-5555-4555-8555-555555555555"),
    /sale changed/i);
});


test("multi-method Review is fenced against changes to each received or old-debt allocation", () => {
  const multi = { ...draft, paymentMode: "multi" as const, paymentMethod: "mixed",
    multiMethods: ["cash","pos"] as ("cash" | "pos")[],
    multiReceived: { cash: "700", transfer: "0", pos: "1000" },
    multiOldDebt: { cash: "0", transfer: "0", pos: "0" },
  };
  const baseline: SaleDrafts = { ...state, active: { ...state.active!, draft: multi } };
  const id = state.active!.id;
  const ok = transitionSaleToReview(baseline, id, multi, reviewed, crypto.randomUUID());
  assert.equal(ok.active?.draft.step,"review");
  assert.deepEqual(ok.active?.draft.multiMethods, ["cash","pos"]);
  const changes = [
    { multiMethods: ["cash","transfer"] as ("cash" | "transfer")[] },
    { multiReceived: { ...multi.multiReceived, cash: "701" } },
    { multiOldDebt: { ...multi.multiOldDebt, pos: "1" } },
  ];
  for (const patch of changes) {
    const changed: SaleDrafts = {
      ...baseline,
      active: { ...baseline.active!, draft: { ...multi, ...patch } },
    };
    assert.throws(() => transitionSaleToReview(changed,id,multi,reviewed,crypto.randomUUID()), /changed while Review/);
    assert.equal(changed.active?.draft.step,"payment");
  }
});

test("returned cash is reduced only inside the exact Payment-to-Review transition", () => {
  const cash = { ...draft, paid: "1500" };
  const ready = { ...reviewed, returnedCashSaleTotal: 1100 };
  const source = { ...state, active: { ...state.active!, draft: cash } };
  const next = transitionSaleToReview(source, state.active!.id, cash, ready, crypto.randomUUID());
  assert.equal(source.active.draft.paid,"1500");
  assert.equal(next.active?.draft.step,"review");
  assert.equal(readSaleDrafts(JSON.stringify(next)).active?.draft.paid,"1100");
  for (const updated of [
    { ...cash, paid: "1600" }, { ...cash, oweEmptiesKey: "new-choice" }, { ...cash, optionalDepositKey: "deposit" },
  ]) {
    assert.throws(() => transitionSaleToReview(
      { ...source, active: { ...source.active, draft: updated } },
      state.active!.id, cash, ready, crypto.randomUUID()), /sale changed/i);
  }
  for (const incompatible of [
    { ...cash, paymentMethod: "transfer" }, { ...cash, oldDebtPaid: "1" }, { ...cash, optionalDepositKey: "deposit" },
  ]) {
    assert.throws(() => transitionSaleToReview(
      { ...source, active: { ...source.active, draft: incompatible } },
      state.active!.id, incompatible, ready, crypto.randomUUID()), /check the cash received/i);
  }
});


test("Review refuses changed older-return and legacy outgoing-crate intent, including exact incompatible choices", () => {
  const extraEmpties = [{ kind: "crate" as const, type: "44444444-4444-4444-8444-444444444444", quantity: 1,
    disposition: "older_debt" as const, expectedOutstanding: 1 }];
  const issuedCrate = { crateTypeId: "44444444-4444-4444-8444-444444444444", pocketCount: 12, family: "NB",
    observedStock: 2, cashReceived: "1800", transferReceived: "100", changeStillOwed: true as const,
    emptiesKey: '["owe-empties-this-sale-v1","test"]' };
  const id = state.active!.id;
  for (const patch of [{ extraEmpties }, { issuedCrate }, { issuedCrate: null }]) {
    const changed = { ...state, active: { ...state.active!, draft: { ...draft, ...patch } } };
    assert.throws(() => transitionSaleToReview(changed, id, draft, reviewed, crypto.randomUUID()), /sale changed/i);
    assert.equal(changed.active.draft.step, "payment");
  }
  for (const incoming of [extraEmpties, [{ ...extraEmpties[0], disposition: "hold" as const, expectedOutstanding: undefined }]]) {
    const incompatible = { ...draft, extraEmpties: incoming, issuedCrate };
    const current = { ...state, active: { ...state.active!, draft: incompatible } };
    assert.throws(() => transitionSaleToReview(current, id, incompatible, reviewed, crypto.randomUUID()), /can’t be saved together/i);
    assert.deepEqual(current.active.draft.extraEmpties, incoming);
  }
  const incomingOnly = { ...draft, extraEmpties };
  const allowed = transitionSaleToReview({ ...state, active: { ...state.active!, draft: incomingOnly } }, id, incomingOnly, reviewed, crypto.randomUUID());
  assert.deepEqual(allowed.active?.draft.extraEmpties, extraEmpties);
  assert.equal(allowed.active?.draft.step, "review");
});


test("Review rejects stale custom amount or refund arrangement and preserves the exact agreement", () => {
  const depositAgreement = {pricing:"custom",refundPolicy:"per-piece",customAmount:5001} as const;
  const original = { ...draft, depositAgreement };
  const current = { ...state, active: { ...state.active!, draft: original } };
  const advance = (value: SaleDrafts) => transitionSaleToReview(value,state.active!.id,original,reviewed,crypto.randomUUID());
  assert.deepEqual(advance(current).active?.draft.depositAgreement,depositAgreement);
  for(const changed of [
    {...depositAgreement,customAmount:5000},
    {...depositAgreement,refundPolicy:"complete-set" as const},
    {pricing:"fixed" as const,refundPolicy:"per-piece" as const},
    undefined,
    null,
  ]) {
    const stale = {...current,active:{...current.active,draft:{...original,depositAgreement:changed}}};
    assert.throws(()=>advance(stale),/sale changed while Review/i);
    assert.equal(stale.active.draft.step,"payment");
  }
  assert.throws(()=>transitionSaleToReview(current,state.active!.id,original,
    {...reviewed,returnedCashSaleTotal:1100},crypto.randomUUID()),/Check the cash received/);
});
