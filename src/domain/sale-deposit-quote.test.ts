import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteSaleDeposit, type SaleDepositTerms } from "./sale-deposit-quote.ts";
import type { EmptiesLineResult, EmptiesMatchResult } from "./sale-empties.ts";

const terms: SaleDepositTerms = { bottleAmount:100, crates:[
  {crateTypeId:"NB-standard",pockets:12,completeAmount:2400,crateOnlyAmount:1000},
  {crateTypeId:"NB-distinct",pockets:12,completeAmount:3000,crateOnlyAmount:1400},
] };
const line = (data: Partial<EmptiesLineResult> = {}): EmptiesLineResult => ({
  productId:"drink-a",crateTypeId:"NB-standard",bottleType:"bottle-a",
  cratesOut:2,bottlesOut:24,cratesSettled:0,bottlesSettled:8,cratesOwed:2,bottlesOwed:16,...data,
});
const result = (...lines: EmptiesLineResult[]): EmptiesMatchResult => ({
  decisions:[],lines,swaps:[],unmatchedCrates:{},unmatchedBottles:{},
  hasShortage:lines.some(x=>x.cratesOwed || x.bottlesOwed),
});

test("quotes one full set, one bare crate and four bottles without double charging", () => {
  const q=quoteSaleDeposit(result(line()),terms);
  assert.equal(q.state,"ready");
  if (q.state !== "ready") return;
  assert.equal(q.amount,3800);
  assert.deepEqual(q.components.map(x=>[x.kind,x.quantity]),[
    ["complete-set",1],["bare-crate",1],["loose-bottle",4],
  ]);
});

test("does not build a full set across different drink lines, or deduce price by pocket count", () => {
  const q=quoteSaleDeposit(result(
    line({cratesOwed:1,bottlesOwed:0,cratesSettled:1,bottlesSettled:24}),
    line({productId:"drink-b",crateTypeId:"NB-distinct",bottleType:"bottle-b",cratesOwed:0,bottlesOwed:12,cratesSettled:2,bottlesSettled:12}),
  ),terms);
  assert.equal(q.state,"ready");
  if (q.state !== "ready") return;
  assert.equal(q.amount,2200);
  assert.equal(q.components.some(x=>x.kind==="complete-set"),false);
  assert.deepEqual(quoteSaleDeposit(result(line({crateTypeId:"unverified NB 12"})),terms),
    {state:"blocked",reason:"unknown-crate",productId:"drink-a"});
});

test("does not mistake a missing rate for a free deposit or guess unresolved returns", () => {
  assert.deepEqual(quoteSaleDeposit(result(line()),{...terms,bottleAmount:null}),
    {state:"blocked",reason:"price-missing",productId:"drink-a",kind:"loose-bottle"});
  assert.deepEqual(quoteSaleDeposit({...result(line()),unmatchedBottles:{"other-bottle":2}},terms),
    {state:"blocked",reason:"unresolved-returns"});
  assert.deepEqual(quoteSaleDeposit(result(line({cratesOwed:0,bottlesOwed:0,cratesSettled:2,bottlesSettled:24})),terms),
    {state:"ready",amount:0,components:[]});
});

test("fails closed on duplicate rate, impossible count or overflowing charge", () => {
  assert.deepEqual(quoteSaleDeposit(result(line()),{...terms,crates:[terms.crates[0],terms.crates[0]]}),
    {state:"blocked",reason:"invalid-terms"});
  assert.deepEqual(quoteSaleDeposit(result(line({bottlesOwed:25})),terms),
    {state:"blocked",reason:"invalid-quantity",productId:"drink-a"});
  assert.deepEqual(quoteSaleDeposit(result(line()),{...terms,bottleAmount:2_000_000_000}),
    {state:"blocked",reason:"amount-too-large",productId:"drink-a"});
});
