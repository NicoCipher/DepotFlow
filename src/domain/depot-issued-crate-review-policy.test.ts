import assert from "node:assert/strict";
import test from "node:test";
import { issuedCrateReviewIssue } from "./depot-issued-crate-review-policy.ts";

const ordinary = {available:true,requiredForRehearsal:false,selected:false,complete:false};

test("a depot with the feature and a depot without it keep ordinary checkout", () => {
  assert.equal(issuedCrateReviewIssue(ordinary), null);
  assert.equal(issuedCrateReviewIssue({...ordinary,available:false}), null);
});

test("a confirmed or selected crate cannot silently become an ordinary sale", () => {
  assert.equal(issuedCrateReviewIssue({...ordinary,selected:true})?.target, "sale-issued-extra-crate");
  assert.equal(issuedCrateReviewIssue({...ordinary,selected:true,complete:true}), null);
  assert.equal(issuedCrateReviewIssue({...ordinary,selected:true,complete:true,available:false})?.target, "sale-method");
});

test("the disposable rehearsal still requires the intended checkout path", () => {
  assert.equal(issuedCrateReviewIssue({...ordinary,requiredForRehearsal:true})?.target, "sale-issued-extra-crate");
});
