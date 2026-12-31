import assert from "node:assert/strict";
import test from "node:test";
import {
  checkoutExtraEmptiesCombinationIssue,
  eligibleOlderCreditUnits,
  extraEmptiesReceiptMatchesExpected,
  formatExtraEmptyDecision,
  hasUnresolvedExtraEmpties,
  parseCheckoutExtraEmptyPreview,
  parseCheckoutExtraEmptyReceipt,
  prepareReviewedExtraEmptiesPayload,
  readDraftExtraEmpties,
  remainingUnmatchedAfterExtraEmpties,
  replaceExtraEmptyDecisionsForPiece,
} from "./checkout-extra-empties-draft.ts";
import { emptySaleDraft, type SaleCatalog, type SaleDraft } from "./sale-builder.ts";
import { matchSaleEmpties } from "./sale-empties.ts";

const id = (tail: string) => "5b100000-0000-4000-9000-0000000000" + tail;
const depotId = id("11");
const customerId = id("12");
const nb = id("21");
const ib = id("22");

test("outgoing crate and incoming extra-return conflicts block either writer without dropping choices", () => {
  const incoming = [{ kind: "crate" as const, type: nb, quantity: 1,
    disposition: "older_debt" as const, expectedOutstanding: 1 }];
  const outgoing = [{ crateTypeId: ib, quantity: 1, pocketCount: 12, family: "IB", observedAvailable: 2 }];
  const issued = { crateTypeId: ib, pocketCount: 12, family: "IB", observedStock: 2,
    cashReceived: "1200", transferReceived: "1000", changeStillOwed: true as const,
    emptiesKey: '["owe-empties-this-sale-v1","test"]' };
  const draft = { extraEmpties: incoming, issuedCrate: issued };
  const before = JSON.stringify(draft);
  assert.equal(checkoutExtraEmptiesCombinationIssue(draft)?.target, "sale-issued-extra-crate");
  assert.equal(JSON.stringify(draft), before);
  assert.equal(checkoutExtraEmptiesCombinationIssue({ extraEmpties: incoming, bareCrates: outgoing })?.target, "sale-bare-crates");
  assert.equal(checkoutExtraEmptiesCombinationIssue({ extraEmpties: incoming, issuedCrate: null })?.target, "sale-issued-extra-crate");
  assert.equal(checkoutExtraEmptiesCombinationIssue({ extraEmpties: incoming, bareCrates: null })?.target, "sale-bare-crates");
  assert.equal(checkoutExtraEmptiesCombinationIssue({ extraEmpties: incoming }), null);
  assert.equal(checkoutExtraEmptiesCombinationIssue({ extraEmpties: [], bareCrates: outgoing }), null);
  assert.equal(checkoutExtraEmptiesCombinationIssue({ issuedCrate: issued }), null);
});

test("readDraftExtraEmpties distinguishes absent, empty, valid, and damaged entries", () => {
  assert.equal(readDraftExtraEmpties(undefined), undefined);
  assert.deepEqual(readDraftExtraEmpties([]), []);
  const valid = [
    { kind: "crate", type: nb, quantity: 1, disposition: "older_debt", expectedOutstanding: 3 },
    { kind: "bottle", type: "Goldberg 60cl", quantity: 2, disposition: "hold" },
  ];
  assert.deepEqual(readDraftExtraEmpties(valid), [valid[1], valid[0]]);
  // Reject malformed entries fail-closed (null)
  assert.equal(readDraftExtraEmpties("bad"), null);
  assert.equal(readDraftExtraEmpties([{ kind: "crate", type: "not-uuid", quantity: 1, disposition: "unallocated" }]), null);
  assert.equal(readDraftExtraEmpties([{ kind: "crate", type: nb, quantity: 0, disposition: "unallocated" }]), null);
  assert.equal(readDraftExtraEmpties([{ kind: "crate", type: nb, quantity: 4, disposition: "older_debt", expectedOutstanding: 3 }]), null);
  assert.equal(readDraftExtraEmpties([{ kind: "crate", type: nb, quantity: 1, disposition: "unallocated", expectedOutstanding: 3 }]), null);
  // Duplicate disposition for same piece
  assert.equal(readDraftExtraEmpties([
    { kind: "crate", type: nb, quantity: 1, disposition: "unallocated" },
    { kind: "crate", type: nb, quantity: 1, disposition: "unallocated" },
  ]), null);
});

test("parseCheckoutExtraEmptyPreview enforces scope, bounds, and deposit reservation", () => {
  const payload = {
    depotId,
    customerId,
    balances: [{ depotId, customerId, kind: "crate", type: nb, outstanding: 3, reserved: 2 }],
  };
  const parsed = parseCheckoutExtraEmptyPreview(payload, depotId, customerId);
  assert.equal(parsed?.length, 1);
  assert.equal(eligibleOlderCreditUnits(parsed![0]), 1);
  assert.equal(parseCheckoutExtraEmptyPreview(payload, id("99"), customerId), null);
  assert.equal(parseCheckoutExtraEmptyPreview({
    ...payload,
    balances: [{ depotId, customerId, kind: "crate", type: nb, outstanding: 2, reserved: 3 }],
  }, depotId, customerId), null);
  assert.equal(parseCheckoutExtraEmptyPreview({
    ...payload,
    balances: [{ depotId, customerId: id("99"), kind: "crate", type: nb, outstanding: 2, reserved: 0 }],
  }, depotId, customerId), null);
});

test("remainingUnmatchedAfterExtraEmpties resolves only exact matched extra quantities", () => {
  const match = {
    unmatchedCrates: { [nb]: 2 },
    unmatchedBottles: { "Goldberg 60cl": 2 },
  };
  assert.equal(hasUnresolvedExtraEmpties(match, undefined), true);
  assert.equal(hasUnresolvedExtraEmpties(match, null), true);

  const partial = [
    { kind: "crate" as const, type: nb, quantity: 1, disposition: "older_debt" as const, expectedOutstanding: 1 },
    { kind: "bottle" as const, type: "Goldberg 60cl", quantity: 2, disposition: "hold" as const },
  ];
  const left = remainingUnmatchedAfterExtraEmpties(match, partial);
  assert.equal(left.valid, true);
  assert.deepEqual(left.unmatchedCrates, { [nb]: 1 });
  assert.deepEqual(left.unmatchedBottles, {});
  assert.equal(hasUnresolvedExtraEmpties(match, partial), true);

  const full = replaceExtraEmptyDecisionsForPiece(partial, "crate", nb, [
    { kind: "crate", type: nb, quantity: 1, disposition: "older_debt", expectedOutstanding: 1 },
    { kind: "crate", type: nb, quantity: 1, disposition: "unallocated" },
  ]);
  assert.equal(hasUnresolvedExtraEmpties(match, full), false);

  // Over-allocated count fails closed
  const tooMany = [{ kind: "crate" as const, type: nb, quantity: 3, disposition: "unallocated" as const }];
  assert.equal(remainingUnmatchedAfterExtraEmpties(match, tooMany).valid, false);
  assert.equal(hasUnresolvedExtraEmpties(match, tooMany), true);
});

test("receipt proof matches canonical #404 payload regardless of order", () => {
  const catalog: SaleCatalog = {
    products: [{
      id: "castle",
      name: "Castle Lite",
      size: null,
      image_url: null,
      bottles_per_crate: 12,
      full_crate_price: 6000,
      half_crate_price: 3000,
      quarter_crate_price: 1500,
      bottle_price: 500,
      available: 24,
      crate_type_id: ib,
      crate_type: { name: "IB 12", is_legacy: false, pocket_count: 12, empty_family: "IB" },
      bottles_returnable: true,
      bottle_type: "Castle Lite bottle",
    }, {
      id: "goldberg",
      name: "Goldberg",
      size: "60cl",
      image_url: null,
      bottles_per_crate: 12,
      full_crate_price: 6000,
      half_crate_price: 3000,
      quarter_crate_price: 1500,
      bottle_price: 500,
      available: 24,
      crate_type_id: nb,
      crate_type: { name: "NB 12", is_legacy: false, pocket_count: 12, empty_family: "NB" },
      bottles_returnable: true,
      bottle_type: "Goldberg 60cl",
    }],
    customers: [{ id: customerId, name: "Buyer", phone: "+2348000000001", empties_deposit_required: false }],
    crateTypes: [
      { id: ib, name: "IB 12", is_legacy: false, pocket_count: 12 },
      { id: nb, name: "NB 12", is_legacy: false, pocket_count: 12 },
    ],
    swapRules: [],
  };
  const draft: SaleDraft = {
    ...emptySaleDraft,
    customerId,
    lines: [{ productId: "castle", quantity: { crates: 0, fraction: 0, bottles: 2 } }],
    emptiesV2: {
      mode: "actual",
      cratesTaken: {},
      returnedCrates: { [nb]: "1" },
      returnedBottles: { "Goldberg 60cl": "2" },
    },
    extraEmpties: [
      { kind: "bottle", type: "Goldberg 60cl", quantity: 2, disposition: "hold" },
      { kind: "crate", type: nb, quantity: 1, disposition: "older_debt", expectedOutstanding: 3 },
    ],
  };
  assert.equal(hasUnresolvedExtraEmpties(matchSaleEmpties(draft, catalog), draft.extraEmpties), false);
  const balances = [{ depotId, customerId, kind: "crate" as const, type: nb, outstanding: 3, reserved: 0 }];
  const payload = prepareReviewedExtraEmptiesPayload({ depotId, customerId }, draft, catalog, balances);
  assert.deepEqual(payload.currentReturns, { crates: [], bottles: [] });
  assert.equal(payload.held.length, 1);
  assert.equal(payload.credits.length, 1);

  const observed = parseCheckoutExtraEmptyReceipt([
    { kind: "crate", type: nb, disposition: "older_debt", quantity: 1, previousOwed: 3, remainingBeforeSale: 2 },
    { kind: "bottle", type: "Goldberg 60cl", disposition: "hold", quantity: 2 },
  ]);
  assert.ok(observed);
  assert.equal(extraEmptiesReceiptMatchesExpected(payload, observed), true);
  assert.equal(extraEmptiesReceiptMatchesExpected(payload, [observed[0]]), false);
  assert.equal(parseCheckoutExtraEmptyReceipt([
    { kind: "crate", type: nb, disposition: "older_debt", quantity: 1, previousOwed: 3, remainingBeforeSale: 1 },
  ]), null);

  const summary = formatExtraEmptyDecision(draft.extraEmpties![1], new Map([[nb, "NB 12"]]));
  assert.equal(summary, "1 NB 12 empty crate → applied to earlier debt");
});

test("extraEmptyReceiptMatchesDraft checks complete list including held empties from emptiesV2.decisions", async () => {
  const { expectedExtraEmptyReceiptFromDraft, extraEmptyReceiptMatchesDraft } = await import("./checkout-extra-empties-draft.ts");
  const draft: Pick<SaleDraft, "extraEmpties" | "emptiesV2"> = {
    extraEmpties: [
      { kind: "crate", type: nb, quantity: 1, disposition: "older_debt", expectedOutstanding: 1 },
    ],
    emptiesV2: {
      mode: "actual",
      cratesTaken: {},
      returnedCrates: { [nb]: "1" },
      returnedBottles: { "Goldberg 60cl": "2" },
      decisions: [
        { productId: "castle", kind: "bottle", returnedType: "Goldberg 60cl", quantity: "2", decision: "hold" },
        { productId: "castle", kind: "bottle", returnedType: "Castle Lite bottle", quantity: "1", decision: "accept" },
      ],
    },
  };
  assert.deepEqual(expectedExtraEmptyReceiptFromDraft(draft), [
    { kind: "bottle", type: "Goldberg 60cl", disposition: "hold", quantity: 2 },
    { kind: "crate", type: nb, disposition: "older_debt", quantity: 1, previousOwed: 1, remainingBeforeSale: 0 },
  ]);

  const exactReceipt = parseCheckoutExtraEmptyReceipt([
    { kind: "bottle", type: "Goldberg 60cl", disposition: "hold", quantity: 2 },
    { kind: "crate", type: nb, disposition: "older_debt", quantity: 1, previousOwed: 1, remainingBeforeSale: 0 },
  ])!;
  assert.equal(extraEmptyReceiptMatchesDraft(draft, exactReceipt), true);

  // Missing held bottle from receipt must fail recovery
  assert.equal(extraEmptyReceiptMatchesDraft(draft, [exactReceipt[1]]), false);
  // Extra unexpected line in receipt must fail recovery
  assert.equal(extraEmptyReceiptMatchesDraft(draft, [
    ...exactReceipt,
    { kind: "bottle", type: "Hero 60cl", disposition: "unallocated", quantity: 1 },
  ]), false);
  // Wrong held quantity must fail recovery
  assert.equal(extraEmptyReceiptMatchesDraft(draft, [
    { ...exactReceipt[0], quantity: 1 },
    exactReceipt[1],
  ]), false);
  // Wrong previousOwed must fail recovery
  assert.equal(extraEmptyReceiptMatchesDraft(draft, [
    exactReceipt[0],
    { kind: "crate", type: nb, disposition: "older_debt", quantity: 1, previousOwed: 2, remainingBeforeSale: 1 },
  ]), false);

  // Merges duplicate hold entries across extraEmpties and emptiesV2.decisions
  const mergedDraft: Pick<SaleDraft, "extraEmpties" | "emptiesV2"> = {
    extraEmpties: [
      { kind: "bottle", type: "Goldberg 60cl", quantity: 1, disposition: "hold" },
      { kind: "crate", type: nb, quantity: 1, disposition: "older_debt", expectedOutstanding: 1 },
    ],
    emptiesV2: {
      mode: "actual",
      cratesTaken: {},
      returnedCrates: { [nb]: "1" },
      returnedBottles: { "Goldberg 60cl": "3" },
      decisions: [
        { productId: "castle", kind: "bottle", returnedType: "Goldberg 60cl", quantity: "2", decision: "hold" },
      ],
    },
  };
  assert.equal(extraEmptyReceiptMatchesDraft(mergedDraft, [
    { kind: "bottle", type: "Goldberg 60cl", disposition: "hold", quantity: 3 },
    exactReceipt[1],
  ]), true);
  assert.equal(extraEmptyReceiptMatchesDraft(mergedDraft, exactReceipt), false);
});

test("earlier empty returns hold an explicit deposit agreement before review",()=>{
  const extraEmpties=[{kind:"bottle",type:"Trophy",quantity:3,disposition:"older_debt",expectedOutstanding:1}] as const;
  const incoming=extraEmpties.map(x=>({...x}));
  assert.equal(checkoutExtraEmptiesCombinationIssue({extraEmpties:incoming,depositAgreement:{pricing:"fixed",refundPolicy:"per-piece"}})?.target,"payment-review-help");
  assert.equal(checkoutExtraEmptiesCombinationIssue({extraEmpties:incoming,depositAgreement:null})?.target,"payment-review-help");
  assert.equal(checkoutExtraEmptiesCombinationIssue({extraEmpties:incoming}),null);
});
