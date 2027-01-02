import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateMultiTender } from "./multi-tenders.ts";
import { allocateSplitTender } from "./sale-tenders.ts";
import { previousDebtAllocationIssue, blockSaleSaveAction, saleSaveBlocker, visibleSaleStep } from "./sale-save-action.ts";

const valid = {
  pending: false, saveUncertain: false, ready: true,
  hasBusinessDate: true, reviewedTotalAvailable: true,
  emptiesValid: true, paidWithinTotal: true, paymentValid: true,
};

test("ordinary Save remains blocked until all amounts, empties, date and catalogue are validated", () => {
  assert.equal(blockSaleSaveAction(valid), false);
  for (const key of [
    "ready", "hasBusinessDate", "reviewedTotalAvailable",
    "emptiesValid", "paidWithinTotal", "paymentValid",
  ] as const) {
    assert.equal(blockSaleSaveAction({ ...valid, [key]: false }), true, key);
  }
  assert.equal(blockSaleSaveAction({ ...valid, pending: true }), true);
});

test("read-only Check Sale is always available for uncertain writes, even with missing prices, old debt and empties", () => {
  const broken = {
    ...valid, saveUncertain: true, ready: false,
    hasBusinessDate: false, reviewedTotalAvailable: false,
    emptiesValid: false, paidWithinTotal: false, paymentValid: false,
  };
  assert.equal(blockSaleSaveAction(broken), false);
  assert.equal(blockSaleSaveAction({ ...broken, pending: true }), true,
    "an in-flight status check must prevent duplicate taps");
});

test("Review gives a specific reason without changing Save or Check Sale eligibility", () => {
  const cases = {
    ready: "catalogue", hasBusinessDate: "date", reviewedTotalAvailable: "drinks",
    emptiesValid: "empties", paidWithinTotal: "paid_total", paymentValid: "payment",
  } as const;
  for (const [field, reason] of Object.entries(cases)) {
    assert.equal(saleSaveBlocker({ ...valid, [field]: false }), reason);
    assert.equal(saleSaveBlocker({ ...valid, [field]: false, saveUncertain: true }), null);
  }
  assert.equal(saleSaveBlocker(valid), null);
  assert.equal(saleSaveBlocker({ ...valid, pending: true, saveUncertain: true }), "pending");
});

test("missing or archived customer cannot hide a pending Check Sale", () => {
  assert.equal(visibleSaleStep({
    customerAvailable: false, saveUncertain: true, draftStep: "review",
  }), "review");
  assert.equal(visibleSaleStep({
    customerAvailable: false, saveUncertain: false, draftStep: "review",
  }), "customer");
  assert.equal(visibleSaleStep({
    customerAvailable: false, saveUncertain: true, draftStep: "payment",
  }), "customer", "do not bypass the ordinary customer prerequisite");
  assert.equal(visibleSaleStep({
    customerAvailable: true, saveUncertain: false, draftStep: "payment",
  }), "payment");
});

test("a depot catches split older debt before saving without blocking recovery or changing actual payments", () => {
  const incoming = {
    methods: ["cash", "pos", "transfer"] as const,
    received: { cash: "3500", pos: "2500", transfer: "2500" },
  };
  const multi = allocateMultiTender(7500, 1000, {
    ...incoming, towardOldDebt: { cash: "500", pos: "500", transfer: "0" },
  });
  const split = allocateSplitTender(7500, 1000, { cash: "3500", transfer: "5000", cashToSale: "3000" });
  for (const legs of [multi, split]) {
    const saved = structuredClone(legs);
    const issue = previousDebtAllocationIssue("depot", legs);
    assert.equal(issue?.target, "sale-split-payment");
    assert.equal(saleSaveBlocker({ ...valid, paymentValid: !issue }), "payment");
    assert.equal(saleSaveBlocker({ ...valid, paymentValid: !issue, saveUncertain: true }), null);
    assert.equal(previousDebtAllocationIssue("shop", legs), null);
    assert.deepEqual(legs, saved);
  }
  const posOnly = allocateMultiTender(7500, 1000, {
    ...incoming, towardOldDebt: { cash: "0", pos: "1000", transfer: "0" },
  });
  assert.equal(previousDebtAllocationIssue("depot", posOnly), null);
  assert.equal(previousDebtAllocationIssue("depot", null), null);
});
